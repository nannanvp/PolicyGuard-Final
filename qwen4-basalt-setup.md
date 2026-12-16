# Qwen4-35B-A3B NVFP4 (Basalt) Local Installation Reference

This document describes the local **Qwen4-35B-A3B NVFP4** inference installation powered by **Basalt** on this laptop, including hardware specs, server configuration, API endpoints, API key authentication setup for locally hosted projects, and operational guidelines.

---

## 1. Overview & Hardware Environment

| Component | Details |
| :--- | :--- |
| **Inference Engine** | Basalt `v0.7.3` (git commit `b644b7636`, upstream `https://github.com/jesdga95/basalt.git`) |
| **Engine Path** | `/home/nannan-veerapandian/ai/basalt` (`./bin/basalt`) |
| **Active Model** | `/home/nannan-veerapandian/ai/models/Qwen4-35B-A3B-NVFP4.basalt` (33 GiB, NVFP4 MoE) |
| **Obsolete Model Backup** | `/home/nannan-veerapandian/ai/models/obsolete/Qwen4-35B-A3B-NVFP4-20261205-old.basalt` (44 GiB) |
| **Model Alias (API `model`)** | `qwen4-35b-a3b` |
| **GPU** | NVIDIA GeForce RTX 5060 Laptop GPU — 8,151 MiB VRAM, Compute Capability `12.0` (Blackwell) |
| **GPU Driver / CUDA** | Driver `595.112.07`, CUDA `13.1` (`V13.1.115`) |
| **CPU** | AMD Ryzen 7 260 w/ Radeon 780M Graphics (8 cores / 16 threads) |
| **System Memory** | 30 GiB RAM + 8.0 GiB Swap |
| **OS Kernel** | Linux `7.0.0-44-generic` |

---

## 2. Server Configuration

The active runtime config lives at `/home/nannan-veerapandian/ai/basalt_config.json`:

```json
{
  "version": 2,
  "models": [
    {
      "alias": "qwen4-35b-a3b",
      "model": "/home/nannan-veerapandian/ai/models/Qwen4-35B-A3B-NVFP4.basalt",
      "gpu": "0",
      "kv": "int8",
      "max-context": 262144,
      "kv-resident": 20480,
      "ple-io": "direct",
      "drafter": "mtp",
      "vision": "dynamic",
      "max-running": 1,
      "vram-reserve-mib": 300,
      "fit-max-tokens": true
    }
  ],
  "engine": {
    "ram-reserve-mib": 512,
    "checkpoint-pool-mib": 512,
    "conversation-cache-disk-mib": 4096
  },
  "server": {
    "port": 8080
  }
}
```

### Configuration Breakdown

- **Model Settings (`models[0]`)**
  - `alias`: `"qwen4-35b-a3b"` — Model identifier expected by `/v1/chat/completions`, `/v1/messages`, and `/v1/responses`.
  - `gpu`: `"0"` — Runs on GPU 0 (RTX 5060 Laptop GPU) with hybrid CPU-resident MoE experts.
  - `kv`: `"int8"` — INT8 quantized KV cache.
  - `max-context`: `262144` — 256K maximum context window.
  - `kv-resident`: `20480` — 20,480 resident KV cache allocation setting.
  - `ple-io`: `"direct"` — Direct I/O mode for parameter/expert loading.
  - `drafter`: `"mtp"` — Multi-Token Prediction (MTP) speculative drafting enabled.
  - `vision`: `"dynamic"` — Dynamic multimodal vision support (text + image inputs via `basalt-vision`).
  - `max-running`: `1` — Single active execution slot; concurrent requests wait in the server queue until the active request finishes.
  - `vram-reserve-mib`: `300` — Keeps 300 MiB VRAM headroom.
  - `fit-max-tokens`: `true` — Clamps `max_tokens` to remaining context instead of failing with HTTP `400`.
- **Engine Settings (`engine`)**
  - `ram-reserve-mib`: `512` — 512 MiB system RAM reserve.
  - `checkpoint-pool-mib`: `512` — 512 MiB checkpoint pool.
  - `conversation-cache-disk-mib`: `4096` — 4 GiB disk-backed conversation prefix/KV cache (`~/.cache/basalt`), enabling high KV cache reuse across turns.
- **Server Settings (`server`)**
  - `port`: `8080` — Listens on TCP port `8080`. Both `basalt-qwen4.service` and `start-qwen4.sh` pass `--host 127.0.0.1`, binding strictly to localhost.

---

## 3. API Key & Authentication (For Locally Hosted Projects)

### Current Status (No Key Required)

Right now, **no `--api-key` or `--api-key-file` is configured** in `basalt-qwen4.service` or `start-qwen4.sh`, and the server is bound only to `127.0.0.1:8080`.

- Any local application can connect immediately without authentication.
- If a client library (such as OpenAI SDK, Anthropic SDK, Vercel AI SDK, or LangChain) requires a non-empty `apiKey` parameter, pass any placeholder string (for example, `"local-basalt"`, which is what OpenCode already uses in `~/.config/opencode/opencode.json`).

### Enabling a Real API Key (Optional / Recommended for Isolation)

If you want your locally hosted project to authenticate with an actual API key—or if you ever expose the server beyond `127.0.0.1`—Basalt enforces key authentication via CLI flags:

- `--api-key <KEY>` — Sets the key inline on the command line.
- `--api-key-file <FILE>` — Reads the key from the **first line** of `<FILE>`, keeping the secret out of `ps` / process listings (recommended).

> [!IMPORTANT]
> `api-key` and `api-key-file` are **command-line-only options**. Basalt explicitly forbids placing `api-key` in `basalt_config.json` and will refuse to start if it appears there.

#### Step-by-Step: Configure `--api-key-file`

1. **Generate a key file** with restricted permissions:
   ```bash
   umask 077
   openssl rand -hex 32 > /home/nannan-veerapandian/ai/.basalt-api-key
   chmod 600 /home/nannan-veerapandian/ai/.basalt-api-key
   cat /home/nannan-veerapandian/ai/.basalt-api-key
   ```

2. **Add `--api-key-file` to the systemd user service** (`/home/nannan-veerapandian/.config/systemd/user/basalt-qwen4.service`):
   Update `ExecStart` to:
   ```ini
   ExecStart=/home/nannan-veerapandian/ai/basalt/bin/basalt serve --config /home/nannan-veerapandian/ai/basalt_config.json --host 127.0.0.1 --api-key-file /home/nannan-veerapandian/ai/.basalt-api-key
   ```

3. **Add `--api-key-file` to the manual launcher** (`/home/nannan-veerapandian/ai/start-qwen4.sh`):
   Update the `exec` line to:
   ```bash
   exec ./bin/basalt serve --config "/home/nannan-veerapandian/ai/basalt_config.json" --host 127.0.0.1 --api-key-file "/home/nannan-veerapandian/ai/.basalt-api-key" "$@"
   ```

4. **Reload and restart Basalt**:
   ```bash
   systemctl --user daemon-reload
   qwen-stop
   qwen-start
   ```

#### Authentication Headers & Guarded Routes

- **Accepted headers**:
  - `Authorization: Bearer <KEY>` (OpenAI standard)
  - `x-api-key: <KEY>` (Anthropic standard)
- **Guarded when a key is set**: `/v1/*` generation/model/control endpoints, `/api/*` console data/docs endpoints, `POST /sleep`, `POST /wake`, and the Web Console UI (which displays a lock screen until the key is entered).
- **Unauthenticated even when a key is set**: `/health`, `/openapi.json`, `/docs`, and `/redoc`.

### Browser CORS Configuration (For Frontend Apps)

If your locally hosted project makes API requests **directly from a browser frontend** (for example from `http://localhost:3000` or `http://localhost:5173`) instead of from a backend server:

- Add `"cors-origin"` under `"server"` in `/home/nannan-veerapandian/ai/basalt_config.json`:
  ```json
  "server": {
    "port": 8080,
    "cors-origin": [
      "http://localhost:3000",
      "http://localhost:5173"
    ]
  }
  ```
- Alternatively, pass `--cors-origin http://localhost:3000` on the command line (repeatable), or proxy `/v1/*` through your project's backend to avoid exposing any API key in browser JavaScript.

---

## 4. API Endpoints & Capabilities

**Base URL:** `http://127.0.0.1:8080`

### Inference & Compatibility Endpoints

| Protocol / Purpose | Endpoint(s) |
| :--- | :--- |
| **OpenAI Chat Completions** | `POST /v1/chat/completions` |
| **OpenAI Legacy Completions** | `POST /v1/completions` |
| **OpenAI Responses API** | `POST /v1/responses` |
| **Anthropic Messages API** | `POST /v1/messages`, `POST /v1/messages/count_tokens` |
| **Model Listing** | `GET /v1/models`, `GET /v1/models/{model}` |
| **Tokenizer** | `POST /tokenize`, `POST /detokenize` |
| **llama.cpp / KoboldCpp Compat** | `POST /apply-template`, `/api/v1/generate`, `/api/extra/generate/stream`, `/api/extra/tokencount` |

### Web Console, Docs & Control Endpoints

| Purpose | Endpoint(s) |
| :--- | :--- |
| **Web Dashboard & Chat UI** | `GET /` (`http://127.0.0.1:8080`) |
| **OpenAPI 3.1 Spec & Docs** | `GET /openapi.json`, `GET /docs` (Swagger UI), `GET /redoc` |
| **Health & Status** | `GET /health`, `GET /status`, `GET /v1/status`, `GET /metrics`, `GET /props`, `GET /slots` |
| **VRAM Sleep / Wake** | `POST /sleep`, `POST /wake` |
| **Cache & Generation Control** | `POST /v1/cache/clear`, `POST /v1/answer_now`, `/v1/load`, `/v1/unload`, `/v1/vram`, `/v1/trace` |

### Supported Capabilities & Basalt Extensions

- **Streaming**: Supported via `"stream": true` (`text/event-stream`).
- **Tool Calling & Structured Output**: Grammar-enforced tool calling and JSON response formats are enabled by default (`--grammar`).
- **Multimodal Vision**: Supports image inputs alongside text (`"vision": "dynamic"`).
- **Reasoning Control**: Supports `reasoning_effort` (`none`, `low`, `medium`, `high`, `xhigh`, `max`). Thinking output is returned in `reasoning_content`.
- **Basalt Request Extensions**: `reasoning_effort`, `thinking`, `thinking_temperature`, `repetition_penalty`, `penalty_last_n`, `session_id` (see `/openapi.json` for exact schemas).

---

## 5. Integration Examples

### Environment Variables (`.env`)

```dotenv
# OpenAI-compatible clients
OPENAI_BASE_URL=http://127.0.0.1:8080/v1
OPENAI_API_KEY=local-basalt
OPENAI_MODEL=qwen4-35b-a3b

# Anthropic-compatible clients (note: no /v1 suffix for official Anthropic SDKs)
ANTHROPIC_BASE_URL=http://127.0.0.1:8080
ANTHROPIC_API_KEY=local-basalt
```
*(Replace `local-basalt` with the contents of `.basalt-api-key` if you enabled `--api-key-file`.)*

### `curl` Quick Check

```bash
# Health check
curl -s http://127.0.0.1:8080/health

# Chat completion (add -H "Authorization: Bearer $OPENAI_API_KEY" if key auth is enabled)
curl -s http://127.0.0.1:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen4-35b-a3b",
    "messages": [{"role": "user", "content": "Hello!"}],
    "reasoning_effort": "low",
    "temperature": 1.0,
    "top_p": 0.95
  }'
```

### Python (`openai` SDK)

```python
import os
from openai import OpenAI

client = OpenAI(
    base_url=os.getenv("OPENAI_BASE_URL", "http://127.0.0.1:8080/v1"),
    api_key=os.getenv("OPENAI_API_KEY", "local-basalt"),
    timeout=1200.0,  # generous timeout for long prefill / queued requests
)

response = client.chat.completions.create(
    model="qwen4-35b-a3b",
    messages=[
        {"role": "system", "content": "You are a concise coding assistant."},
        {"role": "user", "content": "Write a Python function to parse CSV safely."},
    ],
    temperature=1.0,
    top_p=0.95,
    extra_body={"reasoning_effort": "low", "top_k": 20},
)

print(response.choices[0].message.content)
```

### Node.js / TypeScript (`openai` SDK)

```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: process.env.OPENAI_BASE_URL ?? "http://127.0.0.1:8080/v1",
  apiKey: process.env.OPENAI_API_KEY ?? "local-basalt",
  timeout: 1_200_000,
});

const completion = await client.chat.completions.create({
  model: "qwen4-35b-a3b",
  messages: [{ role: "user", content: "Summarize HTTP status 429 handling." }],
  temperature: 1.0,
  top_p: 0.95,
  // @ts-expect-error Basalt extension fields
  reasoning_effort: "low",
  top_k: 20,
});

console.log(completion.choices[0]?.message?.content);
```

### Anthropic SDK (`@anthropic-ai/sdk` or Python `anthropic`)

```ts
import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic({
  baseURL: "http://127.0.0.1:8080",
  apiKey: process.env.ANTHROPIC_API_KEY ?? "local-basalt",
});

const msg = await anthropic.messages.create({
  model: "qwen4-35b-a3b",
  max_tokens: 1024,
  messages: [{ role: "user", content: "Hello from Anthropic SDK!" }],
});
```

### Recommended Sampling Presets

Matches the verified presets configured in `/home/nannan-veerapandian/.config/opencode/opencode.json`:

| Mode | `reasoning_effort` | `temperature` | `top_p` | `top_k` | `presence_penalty` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Reasoning (default / coding)** | `low` or `high` | `1.0` | `0.95` | `20` | — |
| **Non-reasoning (fast / direct)** | `none` | `0.7` | `0.8` | `20` | `1.5` |

> [!TIP]
> For `Qwen4-35B-A3B`, prefer `low` for routine boilerplate/JSON/CRUD and `high` for complex logic or multi-step reasoning. Avoid `xhigh` unless needed, as it spends significantly more thinking tokens.

---

## 6. Service Management, Scripts & File Map

### CLI Helper Commands (`~/.local/bin/`)

| Command | Action |
| :--- | :--- |
| `qwen-start` | Starts `basalt-qwen4.service`, warns if on battery, and waits up to 90s for `/v1/models`. |
| `qwen-stop` | Stops `basalt-qwen4.service` and sends `SIGINT` to any manual `basalt` process to free VRAM/RAM. |
| `qwen-toggle` | Toggles between `qwen-start` and `qwen-stop` (also bound to the desktop launcher). |
| `qwen-status` | Reports running/stopped status plus `nvidia-smi` VRAM usage and GPU temperature. |
| `qwen-ui` | Opens `http://127.0.0.1:8080` in the default browser. |
| `qwen-logs` | Streams live logs via `journalctl --user -u basalt-qwen4.service -n 80 -f`. |

### Key Files & Paths

| File / Directory | Purpose |
| :--- | :--- |
| `/home/nannan-veerapandian/ai/basalt/` | Basalt source repository, CMake release build, and `.venv`. |
| `/home/nannan-veerapandian/ai/basalt/bin/basalt` | Main Basalt server executable. |
| `/home/nannan-veerapandian/ai/models/Qwen4-35B-A3B-NVFP4.basalt` | Active 33 GiB NVFP4 model file. |
| `/home/nannan-veerapandian/ai/basalt_config.json` | Active JSON server/engine/model configuration. |
| `/home/nannan-veerapandian/ai/start-qwen4.sh` | Manual foreground launch script (checks AC power, CPU boost, governor). |
| `/home/nannan-veerapandian/ai/bench-qwen4.sh` | Runs `basalt-bench --hardware` and 16K prefill `conv,struct,prose` benchmarks. |
| `/home/nannan-veerapandian/ai/update-basalt.sh` | Pulls `main` (`git pull --ff-only`) and rebuilds `cmake --build --preset release -j 10`. |
| `/home/nannan-veerapandian/.config/systemd/user/basalt-qwen4.service` | User systemd service (`disabled` by default; started on demand via `qwen-start`). |
| `/home/nannan-veerapandian/.local/share/applications/qwen4-basalt.desktop` | Desktop menu entry with Start, Stop, Dashboard, Logs, and Update actions. |
| `/home/nannan-veerapandian/.config/opencode/opencode.json` | OpenCode integration configured against `local-qwen4/qwen4-35b-a3b`. |

---

## 7. Operational Notes & Pitfalls

1. **Single Concurrency Slot (`max-running: 1`)**:
   - Do not fire parallel requests at `http://127.0.0.1:8080` expecting parallel execution—additional requests will queue behind the active slot.
   - Configure your project's HTTP client with generous timeouts (e.g., 10–20 minutes total request timeout, 10 minutes stream chunk timeout) when sending large prompts or queued batches.
2. **Power Profile & CPU Boost**:
   - Because MoE experts are partially CPU-resident, running on **battery**, with **CPU boost disabled**, or with the **`powersave`** CPU governor substantially reduces decode speed. Keep the 245W AC adapter plugged in and use `performance` mode for full throughput.
3. **Maximize Prefix / KV Cache Reuse**:
   - Keep your system prompt, tool definitions, and stable prefix context byte-for-byte identical across turns so Basalt reuses its in-memory and 4 GiB disk conversation cache.
4. **Temporarily Freeing VRAM (`sleep` / `wake`)**:
   - If another local GPU workload needs the RTX 5060's 8 GiB VRAM temporarily, `POST /sleep` releases GPU memory while keeping engine state and conversations in system RAM; `POST /wake` restores it.
5. **Coexistence with Ollama**:
   - `ollama.service` is also enabled on this system (default port `11434`). Basalt uses port `8080`, so ports do not conflict, though running heavy models in both simultaneously will compete for the 8,151 MiB VRAM and 30 GiB RAM.
