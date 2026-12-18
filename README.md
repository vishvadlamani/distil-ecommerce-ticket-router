# Ecommerce Support Ticket Router

A small model, trained on the [distil labs](https://www.distillabs.ai) platform, that reads an ecommerce support ticket and decides what should happen to it. It is as accurate as the much larger model that taught it, and it costs $0.0047 to route 1,000 tickets on the platform's $1-an-hour GPU.

For each ticket, plus a few facts about the order, the model returns one decision:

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
| `data/` | The exact upload to distil labs: 115 example tickets, the 64-ticket test set, the task description with the rules for generating training data, and the training settings |
| `examples/` | The hand-written tickets and the real customer messages the examples are built from |
| `scripts/` | Builds the upload, checks the generated training data, scores the model and measures cost |
| `src/` | The ticket format, the prompt, the scoring rules and the guardrails that sit around the model |
| `results/` | Every model answer, score and cost measurement behind the numbers below |

## Results

Every model was scored on the same 64 tickets: 24 written by hand and 40 real customer messages. All 64 were labelled before any model saw them, and none was used in training. A decision counts as correct when the intent, the order id and the needs-a-human flag are right, the urgency is within one point, and the action is one the business allows for that intent.

| Model | Hand-written (24) | Real messages (40) | All 64 | Answers in the right format |
|---|---|---|---|---|
| Small model (Qwen3-0.6B), before training | 3 | 0 | 3 (5%) | 61 of 64 |
| Larger model (Qwen3-1.7B), before training | 8 | 15 | 23 (36%) | 62 of 64 |
| Teacher model (GLM 5.3) | 22 | 25 | 47 (73%) | 64 of 64 |
| Larger model, after training | 22 | 23 | 45 (70%) | 64 of 64 |
| **Small model, after training** | **23** | **24** | **47 (73%)** | **64 of 64** |

The trained small model gets the same number right as its teacher. With only 64 test tickets, a difference of a few tickets is within the margin of error, so the larger model's 45 is not meaningfully worse, just more expensive to run.

**Cost.** Both trained models were deployed on the platform and sent more and more tickets at once until they could not go any faster. Cost per 1,000 tickets is the GPU's hourly price divided by the tickets it handled in an hour.

| Model | GPU price | Top speed | Time for one ticket | Cost per 1,000 tickets |
|---|---|---|---|---|
| **Small model** | $1 an hour | 59 tickets a second | about 3 seconds | **$0.0047** |
| Larger model | $3 an hour | over 101 tickets a second | about 1 second | **under $0.0083** |

The larger model was still speeding up when the test ended, so its cost is an upper limit. For comparison, the list price for the same ticket on GPT-5.6 Luna is about $0.29 per 1,000, and on Gemini 3.5 Flash-Lite about $0.48. Neither was scored on the test set; `bun run eval-external` does that once their API keys are set.

## How it decides

- **intent**: one of 12, from order status and delivery problems to returns, refunds, cancellations and account access
- **urgency**: 1 to 5
- **order_id**: copied exactly from the ticket, or from the order facts if the ticket has none
- **sentiment**: angry, frustrated, neutral or positive
- **suggested_action**: one of 13 actions, limited to the ones allowed for that intent (the list is in [src/types.ts](src/types.ts))
- **needs_human**: only when there is a reason, such as a legal threat, suspected fraud, a repeat contact or a request for a person

It reads the ticket and the order facts together. "Where is my order" on a parcel in transit gets a tracking link. The same words on a parcel the carrier marked delivered six days ago open a carrier investigation. Keyword rules cannot tell those apart.

In production the model sits behind a thin layer of guardrails ([src/dispatch.ts](src/dispatch.ts)). It checks every answer is complete, asks once more if not, sends anything still unusable to a person, and enforces the business rules whatever the model said.

## How it was trained

1. **115 example tickets.** 49 written by hand, 6 that try to give the model instructions, and 60 real customer messages labelled by hand ([scripts/build_dataset.ts](scripts/build_dataset.ts)).
2. **The business rules written into the platform's instructions.** The teacher model reads them before writing each training example, for instance that a cancellation after shipping always goes to a person. They are in [data/job_description.json](data/job_description.json).
3. **A small test batch first.** The platform generated 128 examples, and [scripts/check_sample.ts](scripts/check_sample.ts) checked every one against the rules before the full run. The second batch came back clean.
4. **10,042 training examples.** Only 4 broke a rule, and the model was trained on them exactly as generated, with nothing fixed by hand.

## Run it yourself

You need [bun](https://bun.sh) and the [distil CLI](https://docs.distillabs.ai) (`curl -fsSL https://cli-assets.distillabs.ai/install.sh | sh`, then `distil auth`).

```bash
bun install
bun run build-dataset                                              # builds data/
distil dataset create --data ./data                                # upload, returns a dataset id
distil dataset generate-synthetic-data-train --smoke <dataset-id>  # small test batch
distil dataset download -d smoke <smoke-id> && bun run check-sample smoke/train.jsonl --skip 115
distil dataset generate-synthetic-data-train <dataset-id>          # full training data
distil slm create-from-dataset <generated-dataset-id>              # train
distil slm download-predictions <slm-id> && bun run score <predictions.jsonl> --misses
distil deployment create-from-slm <slm-id> && bun run throughput --base-url <url>/v1 --api-key <key> --hourly 1
```

## Limits

- Real messages with no order facts are harder. The small model gets 24 of 40 and its teacher 25, and they mostly miss the same tickets. Adding labelled messages from your own inbox to the examples is how to raise that number.
- It is built for English. Other languages come back in the right format but less accurately.

## License

Apache 2.0.
