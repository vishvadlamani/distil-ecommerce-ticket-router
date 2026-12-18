# Ecommerce Support Ticket Router

A small fine-tuned Qwen3 model that reads a support ticket plus light order metadata and emits one routable JSON object. Trained on the [distil labs](https://www.distillabs.ai) platform. The task's rules live in the platform's data generation instructions, the 10,042 generated tickets were trained on as generated, and the 0.6B student matches its GLM 5.3 teacher on a 64-row held-out test at $0.0047 per 1,000 tickets on the platform's $1/hour GPU.

Every ticket in, one object out:

```json
{
  "intent": "delivery_issue",
  "urgency": 4,
  "order_id": "AC-92831",
  "sentiment": "frustrated",
  "suggested_action": "open_carrier_investigation",
  "needs_human": false
}
```

## What's in the repo

| Folder | What it is |
|---|---|
| `data/` | The exact upload to distil labs: 115 seed tickets, the 64-row test set, the job description with the generation instructions, and the config |
| `examples/` | The hand-written tickets and the real customer messages the seeds are built from |
| `scripts/` | Builds the upload, audits generated data, scores predictions and measures cost |
| `src/` | Ticket schema, prompt builder, scorer and the guardrail wrapper |
| `results/` | Every prediction file, score and cost sweep behind the numbers below |

## Results

64-row held-out test: 24 curated tickets plus 40 real customer messages, labelled before any model ran and never trained on. A row is correct when intent, order id and the human flag are exact, urgency is within one, and the action is allowed for the intent (the platform judge's rules, scored locally by [src/scoring.ts](src/scoring.ts); the platform judge agreed on every slice). 95% Wilson intervals in parentheses. Prediction files for every row are under [results/](results/).

| Model | Curated 24 | Real 40 | Blended 64 | Valid JSON |
|---|---|---|---|---|
| Untrained Qwen3-1.7B | 8/24 (33%, 18–53) | 15/40 (38%, 24–53) | 23/64 (36%, 25–48) | 62/64 |
| Untrained Qwen3-0.6B | 3/24 (13%, 4–31) | 0/40 (0%, 0–9) | 3/64 (5%, 2–13) | 61/64 |
| Teacher: GLM 5.3 low-thinking | 22/24 (92%, 74–98) | 25/40 (63%, 47–76) | 47/64 (73%, 62–83) | 64/64 |
| Tuned Qwen3-1.7B | 22/24 (92%, 74–98) | 23/40 (58%, 42–71) | 45/64 (70%, 58–80) | 64/64 |
| **Tuned Qwen3-0.6B** | 23/24 (96%, 80–99) | 24/40 (60%, 45–74) | 47/64 (73%, 62–83) | 64/64 |

At n = 64 the intervals are about 22 points wide: the 0.6B matches its teacher and the 1.7B is two rows behind. `bun run eval-external` scores GPT-5.6 Luna and Gemini 3.5 Flash-Lite on the same rows when `OPENAI_API_KEY` and `GEMINI_API_KEY` are set.

Cost, measured on the platform's deployments with the 64 test prompts at rising concurrency ([results/deploy-*/sweep.jsonl](results/)):

| Student | GPU tier | Sustained rate | Latency, one request at a time | Cost per 1,000 tickets |
|---|---|---|---|---|
| Tuned Qwen3-0.6B | $1/h | 59 rps at 512 in flight (plateau) | p50 3.1 s, p95 5.0 s | **$0.0047** |
| Tuned Qwen3-1.7B | $3/h | 101 rps at 128 in flight (still rising) | p50 0.8 s, p95 1.1 s | **≤ $0.0083** |

API list prices for the same ticket shape (about 1,100 input and 60 output tokens): GPT-5.6 Luna about $0.29 per 1,000, Gemini 3.5 Flash-Lite about $0.48.

## Reproduce

Needs [bun](https://bun.sh) and the [distil CLI](https://docs.distillabs.ai) (`curl -fsSL https://cli-assets.distillabs.ai/install.sh | sh`, then `distil auth`).

```bash
bun install
bun run build-dataset                                    # data/: 115 seeds, 64 test rows, validated
distil dataset create --data ./data                      # dataset id
distil dataset generate-synthetic-data-train --smoke <dataset-id>   # 128-row smoke (side branch)
distil dataset download -d smoke <smoke-id> && bun run check-sample smoke/train.jsonl --skip 115
distil dataset generate-synthetic-data-train <dataset-id>           # full run on the parent
distil teacher-evaluation create-from-dataset <dataset-id>
distil slm create-from-dataset --config <complete config> <generated-dataset-id>   # once per student
distil slm download-predictions <slm-id> && bun run score <predictions.jsonl> --misses
distil deployment create-from-slm <slm-id> && bun run throughput --base-url <url>/v1 --api-key <key> --hourly 1
```

## How it routes

- **intent**, one of 12: order_status, delivery_issue, return_request, refund_status, exchange, cancellation, product_question, sizing_fit, damaged_item, billing_issue, account_access, other
- **urgency** 1 to 5 on a fixed rubric
- **order_id** copied character for character from the ticket, metadata as fallback, null when absent. The ticket text wins when the two disagree.
- **sentiment**: angry, frustrated, neutral, positive
- **suggested_action**, one of 13 closed actions, constrained per intent (the table lives in [src/types.ts](src/types.ts))
- **needs_human** from explicit triggers: threats, fraud signals, repeat contact, requests for a person, anything automation cannot resolve

The model reasons over ticket plus metadata together. "Where is my order" with a package in transit for two days gets a tracking link. The same sentence with the carrier reporting delivery six days ago is a lost package and opens a carrier investigation. Keyword rules cannot make that distinction; this is the argument for a model in the loop.

[src/dispatch.ts](src/dispatch.ts) is the production wrapper: schema validation with one retry, fail-closed to a human on unusable output, and mechanical clamps for the contract's hard rules. Clamp rates are surfaced per decision so drift is visible in monitoring.

## Training data

All generated on the platform, with no hand-written patch rows:

1. **115 seeds** ([scripts/build_dataset.ts](scripts/build_dataset.ts)): 49 hand-authored tickets ([scripts/build_seeds.ts](scripts/build_seeds.ts)), 6 manipulation tickets ([scripts/injection_seeds.ts](scripts/injection_seeds.ts)) and 60 hand-labelled real customer messages ([scripts/real_train_labels.ts](scripts/real_train_labels.ts)), all rendered by the production prompt builder and validated for schema, action coherence, every threshold rule, verbatim ids, unique bodies and split hygiene.
2. **The contract's rules in the generation prompt**: `synthetic_data_generation_instructions` in [data/job_description.json](data/job_description.json) carries the exact input template, fourteen numbered label rules in the system prompt's words with their symmetric cases, and the variety to cover; `synthgen.mutators` in [data/config.yaml](data/config.yaml) spread the rows over order state, register and manipulation type.
3. **Smoke gate before the generation credit**: [scripts/check_sample.ts](scripts/check_sample.ts) audits generated rows against every rule ([scripts/contract_rules.ts](scripts/contract_rules.ts)) without rewriting any. Smoke 1: 148 rows, 0 hard-rule violations, one coverage gap fixed with a sentence; smoke 2: 156 rows, clean.
4. **10,042 generated tickets** from `zai.glm-5.3-low-thinking`: 4 rows (0.04%) break a hard rule, 75 (0.7%) have a template defect, every policy boundary holds across hundreds of rows ([results/full-97b42e81/](results/full-97b42e81/)). Trained on as generated.

## Limitations

English-first: the model answers non-English tickets in valid JSON but with reduced accuracy. Raw social-media messages without order metadata sit outside the training distribution; accuracy there is 57.5 to 60 percent against the teacher's 62.5, and the misses are largely the teacher's own. Both students route "any update on my delivery? nothing has arrived yet" on a delivered order as a status question; it is the next seed to add. The 1.7B's throughput plateau was not reached in the sweep, so its cost figure is an upper bound.

## License

Apache 2.0.
