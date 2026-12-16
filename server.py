import time
from contextlib import asynccontextmanager
import hashlib
import json
import logging
import os
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from threading import Event, Lock, Thread
from uuid import UUID
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
import main
import request_log as trace

ROOT = Path(__file__).parent
CACHE = ROOT / 'catalog.json'
WARNING = ROOT / '.warning'

CATALOG_TTL = 60 * 60
refresh_lock = Lock()
refresh_requested = Event()


def cache_remaining(data):
    if not data.get('raw', '').strip():
        return 0
    try:
        updated = datetime.fromisoformat(data['updated'])
        age = time.time() - updated.timestamp()
        return CATALOG_TTL - age if 0 <= age < CATALOG_TTL else 0
    except (KeyError, ValueError, TypeError, OSError, OverflowError):
        return 0


def refresh_loop(stop):
    while not stop.is_set():
        with jobs_lock:
            prune_jobs()
        if not refresh_requested.wait(60):
            continue
        refresh_requested.clear()
        with refresh_lock:
            if not stop.is_set() and not cache_remaining(read()):
                update_cache()


@asynccontextmanager
async def lifespan(app):
    stop = Event()
    refresh_requested.set()
    worker = Thread(target=refresh_loop, args=(stop,), daemon=True, name='catalog-refresh')
    worker.start()
    try:
        yield
    finally:
        stop.set()
        refresh_requested.set()
        worker.join(timeout=0.5)


app = FastAPI(docs_url=None, redoc_url=None, lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['localhost', '127.0.0.1', 'testserver'])


@app.middleware('http')
async def log_request(request, call_next):
    path = request.url.path
    if request.method == 'POST' and path.startswith('/api/recommendations/'):
        path = '/api/recommendations'
    if path not in ('/api/refresh', '/api/recommendations'):
        return await call_next(request)
    with trace.request(f'{request.method} {path}') as span:
        response = await call_next(request)
        span.code = response.status_code
        return response


busy = Lock()
selection_stage = 'idle'


def selection_progress(message):
    global selection_stage
    line = message.strip()
    if line.startswith(('Диагностика:', 'Пакет ', 'Предварительно отобрано:', 'Подходящих мероприятий:',
                        'Пакетов успешно', 'Ограничено:', 'Валидных оценок', 'Ошибка API:')):
        print('[UniRadar]', line, flush=True)
    if line.startswith('Статус GigaChat:'):
        status = line.split(':', 1)[1].strip()
        if status in main.FORMAT_ERRORS | {'blacklist', 'нет ответа', 'stop', 'partial'}:
            print('[UniRadar] Статус пакета:', status, flush=True)
        else:
            print('[UniRadar] Пакет не обработан: незавершённый ответ', flush=True)
    if message.startswith('GigaChat анализирует'):
        selection_stage = 'analyzing'
    elif message.startswith('Валидных оценок'):
        selection_stage = 'assembling'

for name in ('gigachat', 'httpx', 'httpcore', 'urllib3'):
    logging.getLogger(name).setLevel(logging.CRITICAL)

CATEGORIES = {
    'Стажировки': 'стажиров|internship',
    'Конференции': 'конференц|conference',
    'Гранты': 'грант|grant',
    'Стипендии': 'стипенди|scholarship',
    'Олимпиады': 'олимпиад',
    'Хакатоны': 'хакатон|hackathon',
    'Конкурсы': 'конкурс|competition',
    'Обучение': 'образовательн|курс обучения|летняя школа',
}


def safe(text):
    for key in ('NODUL_WEBHOOK_URL', 'GIGACHAT_CREDENTIALS'):
        value = os.getenv(key)
        if value:
            text = text.replace(value, '')
    return text


def link(url):
    try:
        parts = urlsplit(url)
        if parts.scheme in ('https', 'http') and parts.hostname and not parts.username:
            return url
    except ValueError:
        pass
    return ''


def card(record):
    body = record['text']
    url = next((link(u) for u in record['urls'] if link(u)), '')
    identity = main.normalized_url(url) if url else record['source'] + body
    title = re.split(r'\s+\|\s+|(?<=[.!?])\s+(?=[А-ЯA-Z])', body)[0]
    category = next((k for k, pattern in CATEGORIES.items() if re.search(pattern, body, re.I)), '')
    opened = re.search(r'при[её]м заявок открыт|регистрация открыта|applications open', body, re.I)
    deadline = main.parse_date(record['deadline']) if re.fullmatch(r'\d\d\.\d\d\.\d{4}', record['deadline']) else None
    return dict(id=hashlib.sha256(identity.encode()).hexdigest()[:24],
                title=title[:150] + ('…' if len(title) > 150 else ''), text=body,
                source=record['source'], category=category, url=url,
                catalog=link(record['catalog_url']), deadline=record['deadline'],
                due=deadline.isoformat() if deadline else '',
                status='Приём открыт' if opened else 'Приём нужно уточнить')


def snapshot(data):
    raw = data.get('raw', '')
    records, _ = main.parse_catalog(raw)
    items = [card(r) for r in records]
    names = dict.fromkeys(s.strip() for s in re.findall(r'^===[ \t]*(.+?)[ \t]*===\s*$', raw, re.M)
                          if not re.match('Ошибка|Диагностика', s.strip()))
    names.update(dict.fromkeys(i['source'] for i in items))
    sources = []
    for name in names:
        count = sum(i['source'] == name for i in items)
        sources.append(dict(name=name, count=count, status='Получены данные' if count else 'Не проверено'))
    today = date.today()
    soon = [i for i in items if today.isoformat() <= i['due'] < (today + timedelta(days=7)).isoformat()]
    return dict(items=items, updated=data.get('updated'), sources=sources,
                stats=dict(total=len(items), available=10, selected=18, depth=20, soon=len(soon)),
                warning=WARNING.exists())


def read():
    try:
        data = json.loads(CACHE.read_text(encoding='utf8'))
        if isinstance(data['raw'], str) and data['updated']:
            return data
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {}


@app.get('/api/health')
def health():
    return {'ok': True}


@app.get('/api/opportunities')
def opportunities():
    cached = read()
    if not cache_remaining(cached) and not refresh_lock.locked() and not WARNING.exists():
        refresh_requested.set()
    return dict(snapshot(cached), refreshing=refresh_lock.locked())


@app.get('/api/catalog-status')
def catalog_status(received: int | None = None, scored: int | None = None,
                   threshold: int | None = None, shown: int | None = None):
    if (None not in (received, scored, threshold, shown)
            and 0 <= shown <= received and 0 <= scored <= received and 0 <= threshold <= 100):
        print(f'[UniRadar] JS получил: {received}, с оценкой: {scored}, порог: {threshold}, '
              f'показано: {shown}', flush=True)
    return dict(stage=selection_stage, refreshing=refresh_lock.locked(), updated=read().get('updated'),
                warning=WARNING.exists())


@app.get('/api/stats')
def stats():
    return opportunities()['stats']


@app.get('/api/sources')
def sources():
    data = opportunities()
    return {k: data[k] for k in ('sources', 'updated', 'stats', 'warning')}


def acquire():
    if not busy.acquire(False):
        raise HTTPException(409, 'Дождитесь завершения текущего запроса.')


@app.post('/api/refresh')
def refresh():
    if busy.locked() or not refresh_lock.acquire(blocking=False):
        raise HTTPException(409, 'Каталог уже обновляется.')
    try:
        return update_cache()
    finally:
        refresh_lock.release()


def update_cache():
    try:
        stage = 'получение данных Nodul'
        raw = safe(main.fetch_catalog())
        data = dict(raw=raw, updated=datetime.now().astimezone().isoformat())
        stage = 'разбор каталога Nodul'
        result = snapshot(data)
        if not result['items']:
            stage = 'после обработки нет пригодных объявлений'
            raise ValueError()
        stage = 'сохранение кэша'
        tmp = CACHE.with_suffix('.json.tmp')
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding='utf8')
        tmp.replace(CACHE)
        WARNING.unlink(missing_ok=True)
        trace.log(f"Каталог обновлён: {len(result['items'])} объявлений")
        return dict(result, warning=False)
    except Exception as exc:
        trace.failure(stage, exc)
        trace.log(f'Переход к кэшу: {stage} — {type(exc).__name__}, {trace.describe(exc)}')
        try:
            WARNING.touch()
        except OSError as warning_error:
            trace.failure('запись предупреждения о кэше', warning_error)
        return dict(opportunities(), warning=True, refreshing=False)



ACTIVITIES = {
    'Конкурсы', 'Конференции', 'Стажировки', 'Образовательные программы',
    'Гранты', 'Олимпиады', 'Хакатоны', 'Исследования', 'Волонтёрство'
}
OPTIONAL = ('Имя', 'Университет', 'Направление обучения', 'Курс обучения', 'Твои исследования и проекты')


def activity_for(record):
    category = card(record)['category']
    if category:
        return 'Образовательные программы' if category == 'Обучение' else category
    text = record['text']
    if re.search(r'волонт[её]р|добровольчеств|volunteer', text, re.I):
        return 'Волонтёрство'
    if re.search(r'исследовательск\w* (проект|программ|групп)|участи\w* в исследован|research (project|program)', text, re.I):
        return 'Исследования'
    return ''


def validate_profile(profile):
    fields = set(OPTIONAL) | {'Виды деятельности', 'Твои интересы'}
    if set(profile) - fields:
        raise HTTPException(422, 'Проверьте поля профиля.')
    selected = profile.get('Виды деятельности')
    if not isinstance(selected, list) or not selected or not set(selected) <= ACTIVITIES:
        raise HTTPException(422, 'Выберите хотя бы один вид деятельности из списка.')
    tags = profile.get('Твои интересы')
    if not isinstance(tags, list) or not 3 <= len(tags) <= 5:
        raise HTTPException(422, 'Укажите от 3 до 5 интересов.')
    tags = [' '.join(t.split()) for t in tags]
    if (any(not t or len(t) > 180 or ',' in t for t in tags)
            or len({t.lower() for t in tags}) != len(tags)):
        raise HTTPException(422, 'Интересы должны быть разными и непустыми.')
    payload = {'Твои интересы': tags, 'Виды деятельности': sorted(set(selected))}
    for key in OPTIONAL:
        value = profile.get(key, '')
        if not isinstance(value, str) or len(value) > (4000 if key == OPTIONAL[-1] else 180):
            raise HTTPException(422, 'Проверьте поле «' + key + '».')
        if value.strip() and key != 'Имя':
            payload[key] = value.strip()
    project = payload.get('Твои исследования и проекты', '')
    topics = '\n'.join(tags + [re.sub(r'[,;\n]+', ' ', project)])
    return payload, topics


# Keep completed results in memory so a disconnected browser can resume the same job.
jobs = {}
jobs_lock = Lock()


def prune_jobs():
    now = time.monotonic()
    for key in list(jobs):
        if jobs[key][0] <= now:
            del jobs[key]


def run_job(job_id, payload, topics):
    try:
        result = dict(status='done', result=build_selection(payload, topics))
    except HTTPException as exc:
        result = dict(status='failed', detail=exc.detail)
    except Exception as exc:
        trace.failure('фоновая подборка', exc)
        result = dict(status='failed', detail='Ошибка формирования подборки. Проверьте журнал сервера.')
    with jobs_lock:
        jobs[job_id] = (time.monotonic() + 3600, result)


@app.get('/api/recommendations/{job_id}')
def selection_result(job_id: UUID):
    with jobs_lock:
        prune_jobs()
        if job_id not in jobs:
            raise HTTPException(404, 'Подборка больше не хранится на сервере. Запустите новую.')
        result = jobs[job_id][1]
        return result or dict(status='running', stage=selection_stage)


@app.post('/api/recommendations')
def recommendations(profile: dict[str, str | list[str]]):
    payload, topics = validate_profile(profile)
    acquire()
    return build_selection(payload, topics)


@app.post('/api/recommendations/{job_id}', status_code=202)
def start_selection(job_id: UUID, profile: dict[str, str | list[str]]):
    payload, topics = validate_profile(profile)
    with jobs_lock:
        prune_jobs()
        if job_id not in jobs:
            acquire()
            jobs[job_id] = (float('inf'), None)
            try:
                Thread(target=run_job, args=(job_id, payload, topics), daemon=True).start()
            except Exception:
                del jobs[job_id]
                busy.release()
                raise
        return dict(status='accepted')


def build_selection(payload, topics):
    global selection_stage
    try:
        selection_stage = 'refreshing'
        with refresh_lock:
            cached = read()
            remaining = cache_remaining(cached)
            if remaining:
                raw = cached['raw']
                warning = WARNING.exists()
                trace.log(f'Nodul: используем кэш, до обновления {remaining:.0f} с')
            else:
                warning = update_cache()['warning']
                raw = read().get('raw')
        if not raw:
            raise HTTPException(503, 'Не удалось обновить каталог. Сохранённых данных нет. Попробуйте ещё раз.')
        warnings = []
        if warning:
            warnings.append('Не удалось обновить каталог. Подборка основана на последней успешной загрузке.')
        selection_stage = 'processing'
        today = date.today()
        parsed, counts = main.parse_catalog(raw, today)
        records = {r['id']: r for r in parsed}
        selected = payload['Виды деятельности']
        allowed = {key for key, record in records.items() if activity_for(record) in selected}
        origin = 'кэш' if remaining or warning else 'Nodul'
        print(f"[UniRadar] {origin}: {counts['raw']} записей, отсеяно парсером: {counts['filtered']}, "
              f"после парсинга: {len(records)}, после выбора видов: {len(allowed)}", flush=True)

        def response(items, state, unscored=None):
            unscored = unscored or []
            print(f'[UniRadar] Ответ API: оценено {len(items)}, без оценки {len(unscored)}, '
                  f'состояние: {state}', flush=True)
            return dict(recommendations=items, unscored=unscored, warnings=warnings, state=state)

        if not allowed:
            trace.log('GigaChat: запрос не отправлен, нет выбранных видов мероприятий')
            return response([], 'no_activity')
        result = main.recommend(json.dumps(payload, ensure_ascii=False), raw, today=today,
                                allowed_ids=allowed, topics=topics, progress=selection_progress)
        selection_stage = 'assembling'
        stats = result['batch_stats'] or {}
        print('[UniRadar] TF-IDF:', result['stats']['candidates'],
              'пакетов отправлено:', stats.get('sent', 0), 'успешно:', stats.get('successful', 0),
              'повторов:', stats.get('retries', 0), 'числовых оценок:', stats.get('numeric', 0),
              'отклонено записей:', stats.get('rejected', 0), 'недоступно:', stats.get('unavailable', 0),
              'дубликатов:', stats.get('duplicates', 0), flush=True)
        warnings.extend(result.get('warnings', []))
        scored, pending = {}, {}
        # При локальном поиске один и тот же ID может оказаться в обоих списках.
        eligible = allowed.difference(stats.get('unavailable_ids', []))
        for row in result['recommendations']:
            key, value = row['id'], row.get('relevance')
            if key not in eligible or key in scored:
                continue
            if type(value) not in (int, float) or not 0 <= value <= 100:
                pending[key] = None
                continue
            scored[key] = dict(card(records[key]), relevance=value,
                               reason=safe(row.get('reason') or ''),
                               evidence=safe(row.get('evidence') or ''),
                               event_quote=safe(row.get('event_quote') or '') or None,
                               event_date=safe(row.get('event_date') or '') or None,
                               note='Формальные требования неизвестны'
                               if row.get('eligibility_status', 'unknown') == 'unknown'
                               else safe(row.get('eligibility_note') or ''))
        for row in result['unscored']:
            if row['id'] in eligible:
                pending[row['id']] = None
        unscored = [dict(card(records[key]), relevance=None) for key in pending if key not in scored]
        if scored or unscored:
            return response(list(scored.values()), 'ok' if scored else 'unscored', unscored)
        if result['mode'] == 'none':
            return response([], 'no_candidates')
        if result['mode'] != 'gigachat':
            return response([], 'no_valid_scores' if stats.get('format_errors') else 'analysis_failed')
        if stats.get('unavailable') == result['stats']['candidates']:
            return response([], 'unavailable')
        if stats.get('unavailable'):
            return response([], 'partial_unavailable')
        return response([], 'no_valid_scores')
    except HTTPException as exc:
        trace.failure(f'подборка, {selection_stage}', exc)
        raise
    except Exception as exc:
        trace.failure(f'подборка, {selection_stage}', exc)
        raise HTTPException(502, 'Не удалось получить корректный ответ GigaChat. Повторите запрос.') from None
    finally:
        selection_stage = 'idle'
        busy.release()


app.mount('/', StaticFiles(directory=ROOT / 'web', html=True))
