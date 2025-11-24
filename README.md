# Chess · Minimal Stockfish Client

Локальный шахматный клиент: только Stockfish по UCI, две простые схемы игры (человек против движка или Stockfish против Stockfish), история ходов и короткий анализ нескольких PV-линий.

## Что умеет
- Human vs Stockfish и Stockfish vs Stockfish (шагами или автоплей).
- Валидные ходы с подсветкой, история в один столбец.
- Анализ позиции: оценка + несколько PV-линий от Stockfish.
- Никаких аккаунтов, сетевого мультиплеера, таймеров, премувов или кастомных движков.

## Запуск
Требуется Go 1.22+ и Node 18+.

1) Указать путь к бинарю Stockfish (по умолчанию `stockfish/stockfish-ubuntu-x86-64-avx2`):
```bash
echo "STOCKFISH_BIN=/abs/path/to/stockfish" > config.env
```

2) Собрать фронтенд (статические файлы кладутся в `server/static`):
```bash
cd web
npm install
npm run build
```

3) Запустить сервер:
```bash
cd ..
go run ./cmd/server          # или go build -o chess-server ./cmd/server && ./chess-server
# PORT и WEB_PATH (префикс) можно задать в окружении или config.env
```

Открывайте `http://localhost:8000` (или с учетом `WEB_PATH`). Единственный экран: доска, панель настроек (режим, сторона человека, лимит времени/глубины для Stockfish), список ходов и блок анализа.

## API (кратко)
- `POST /api/game/new` — старт новой партии (режим, human_color, base_fen, stockfish {mode: time|depth, value}).
- `GET /api/game/state?id=...` — текущее состояние: FEN, ходы, легальные ходы, статус, оценка последнего анализа.
- `POST /api/game/move` — ход человека (`id`, `move` в UCI). Если очередь движка — ходит сразу.
- `POST /api/game/engine-move` — сделать ход движком (для Stockfish vs Stockfish или когда на очереди движок).
- `POST /api/game/analyse` — анализ позиции/PV (параметр `multipv` до 5).

## Разработка
Фронтенд: React + TypeScript + Vite + Tailwind (конфиг по умолчанию, без доп. страниц). Основные файлы: `web/src/App.tsx`, `web/src/board.tsx`, `web/src/chess.ts`. Back-end: `internal/app` (маршруты и хранение состояния в памяти), `internal/engine` (UCI-обертка), `internal/config` (конфиг/пути).
