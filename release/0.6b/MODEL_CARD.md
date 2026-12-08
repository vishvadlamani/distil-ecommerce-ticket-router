---
license: apache-2.0
base_model: Qwen/Qwen3-0.6B
pipeline_tag: text-classification
language:
  - en
tags:
  - ecommerce
  - customer-support
  - ticket-routing
  - structured-output
  - distil-labs
  - qwen3
---

# distil-qwen3-0.6b-ecom-ticket-router

A Qwen3-0.6B fine-tuned on the [Distil Labs](https://www.distillabs.ai) platform to route ecommerce support tickets. It reads raw ticket text plus light order metadata and emits one JSON object a helpdesk can act on directly. On the 64-row held-out test it matches its teacher, `zai.glm-5.3-low-thinking` (47/64 each), returns schema-valid JSON on every row, and serves at a measured $0.0047 per 1,000 tickets on the platform's $1/hour GPU.

This is round 2 of the router. Round 1 (August 2026, a Qwen3-1.7B with a label-repair script) is at [vishinvents/distil-qwen3-1.7b-ecom-ticket-router](https://huggingface.co/vishinvents/distil-qwen3-1.7b-ecom-ticket-router). Round 2 trains on the platform's generated data as generated: the contract's rules went into the generation instructions, and 10,042 generated tickets broke a rule 4 times.

Reference implementation, seeds, scripts, every prediction file and the run log: [github.com/vishvadlamani/distil-ecommerce-ticket-router](https://github.com/vishvadlamani/distil-ecommerce-ticket-router).

## Task contract

Input, rendered exactly as in `buildRouterPrompt` (see the repo), with the system prompt in `model_client.py`:

```
Ticket:
"""
Subject: <subject or (no subject)>
Channel: email | chat | contact_form
Body:
<raw customer text>
"""

Order metadata:
"""
order_id: <value or none>
order_status: none | processing | shipped | in_transit | delivered | returned | refund_initiated
days_since_order: <integer or none>
previous_contacts: <integer>
"""
```

Output, one JSON object:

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

| Field | Values |
|---|---|
| `intent` | order_status, delivery_issue, return_request, refund_status, exchange, cancellation, product_question, sizing_fit, damaged_item, billing_issue, account_access, other |
| `urgency` | 1 to 5 |
| `order_id` | copied verbatim from the ticket text, else from the metadata, else null |
| `sentiment` | angry, frustrated, neutral, positive |
| `suggested_action` | one the intent allows (table below) |
| `needs_human` | true only on an explicit trigger: chargeback or legal threat, suspected fraud, two or more previous contacts, a request for a person, or an action automation cannot complete |

| Intent | Allowed actions |
|---|---|
| order_status | send_tracking_link, escalate_to_agent |
| delivery_issue | open_carrier_investigation, escalate_to_agent |
| return_request | send_return_label, escalate_to_agent |
| refund_status | send_refund_timeline, escalate_to_billing, escalate_to_agent |
| exchange | process_exchange, escalate_to_agent |
| cancellation | cancel_order, escalate_to_agent |
| product_question | answer_from_faq, escalate_to_agent |
| sizing_fit | send_sizing_guide, answer_from_faq |
| damaged_item | send_replacement, escalate_to_agent |
| billing_issue | escalate_to_billing, answer_from_faq |
| account_access | send_password_reset, escalate_to_agent |
| other | no_action, escalate_to_agent |

Business rules the training data follows: a cancellation on a shipped, in-transit or delivered order escalates; a return or exchange past day 35 escalates; an order in processing for eight days or more escalates.

## Results

64-row held-out test: 24 curated tickets plus 40 real customer messages from a public support corpus, labelled before any model ran on them and never trained on. A row is correct when intent, order_id and needs_human are exact, urgency is within 1, and the action is allowed for the intent. 95% Wilson intervals.

| Model | Curated 24 | Real 40 | Blended 64 | Valid JSON |
|---|---|---|---|---|
| Untrained Qwen3-0.6B | 3/24 | 0/40 | 3/64 (5%, 2–13) | 61/64 |
| Teacher, GLM 5.3 low-thinking | 22/24 | 25/40 | 47/64 (73%, 62–83) | 64/64 |
| Tuned Qwen3-1.7B (same data) | 22/24 | 23/40 | 45/64 (70%, 58–80) | 64/64 |
| **This model** | **23/24** | **24/40** | **47/64 (73%, 62–83)** | **64/64** |

Cost, measured on a distil labs deployment with the 64 test prompts at rising concurrency: 59 requests per second at the plateau (512 in flight) on the $1/hour GPU, which is **$0.0047 per 1,000 tickets**. All 4,992 requests of the sweep returned valid JSON. Single-request latency on that tier: p50 3.1 s, p95 5.0 s.

## Usage

Ollama, with the GGUF and Modelfile in this repo:

```bash
ollama create ecom-router-0.6b -f Modelfile
```

Transformers. Use the system prompt from `model_client.py`, disable thinking, decode greedily:

```python
from transformers import AutoModelForCausalLM, AutoTokenizer
import torch

tok = AutoTokenizer.from_pretrained("vishinvents/distil-qwen3-0.6b-ecom-ticket-router")
model = AutoModelForCausalLM.from_pretrained("vishinvents/distil-qwen3-0.6b-ecom-ticket-router", dtype=torch.bfloat16)
messages = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": rendered_ticket}]
enc = tok.apply_chat_template(messages, add_generation_prompt=True, enable_thinking=False,
                              return_tensors="pt", return_dict=True)
out = model.generate(**enc, max_new_tokens=120, do_sample=False)
print(tok.decode(out[0][enc["input_ids"].shape[1]:], skip_special_tokens=True))
```

These merged weights reproduce the platform's predictions row for row at temperature 0 with thinking disabled (verified on 8 sampled test rows). The LoRA adapter is in `adapter/` for use on the base model.

## Training

- Platform: distil labs. Student: Qwen/Qwen3-0.6B, LoRA rank 64, 4 epochs, learning rate 5e-5, merged to bf16.
- Teacher: `zai.glm-5.3-low-thinking`, temperature 0.6.
- Seeds: 115 rows (49 hand-written, 6 prompt-injection cases, 60 hand-labelled real messages).
- Generated training data: 10,042 rows with the contract's rules in the generation instructions. An audit over every row found 4 hard-rule violations (0.04%). Trained on as generated.

## Limitations

- On real messages with no order metadata, accuracy is 24/40; most misses are tickets the teacher also misses. Add labelled real tickets from your own inbox as seeds before production.
- With 64 test rows the interval is about 22 points wide. Re-runs at temperature 0 through live deployments scored 49/64 and 50/64.
- English-centric. Twelve fixed intents; anything else is `other`.
- Run it behind a guardrail layer that validates the JSON, enforces the action table and the escalation rules, and sends unusable output to a person. The reference implementation includes one.

## License

Apache 2.0, from the Qwen3 base. The teacher's licence (MIT) is included as `TEACHER_LICENSE`.
