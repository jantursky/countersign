# countersign demo

A support agent wants to refund 180 € and has to wait for a person. The model is scripted, so no API key is needed.

In the browser only (this is what gets deployed), from this directory:

```sh
bun run dev
```

Against the real LangGraph graph and FastAPI router, in two terminals:

```sh
uv run --project ../../packages/python --with uvicorn uvicorn app:app --app-dir server --port 8000
VITE_API=1 bun run dev
```

Vite proxies `/api` to `http://127.0.0.1:8000`; set `API_URL` to use another address.

Tests run against a production build: `bun run build && bun run test:e2e`. The library in `packages/vue` has to be built first.
