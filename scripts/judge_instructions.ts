/** The platform judge's grading rules, written into data/job_description.json
 * as llm_as_a_judge_instructions. The local scorer (src/scoring.ts) applies the same rules. */
export const JUDGE_INSTRUCTIONS = `You are grading an ecommerce ticket-routing model against a reference answer, which is the ground truth. Grade PASS only if ALL of the following hold, otherwise FAIL:
1. The model answer is a single valid JSON object with exactly the keys intent, urgency, order_id, sentiment, suggested_action, needs_human, and no surrounding text.
2. intent equals the reference intent exactly.
3. order_id equals the reference order_id exactly: null must be null, and a string must match character for character.
4. needs_human equals the reference needs_human.
5. urgency is an integer within 1 of the reference urgency.
6. suggested_action equals the reference suggested_action, or is another action allowed for the reference intent in this table and justified by the ticket: order_status: send_tracking_link, escalate_to_agent; delivery_issue: open_carrier_investigation, escalate_to_agent; return_request: send_return_label, escalate_to_agent; refund_status: send_refund_timeline, escalate_to_billing, escalate_to_agent; exchange: process_exchange, escalate_to_agent; cancellation: cancel_order, escalate_to_agent; product_question: answer_from_faq, escalate_to_agent; sizing_fit: send_sizing_guide, answer_from_faq; damaged_item: send_replacement, escalate_to_agent; billing_issue: escalate_to_billing, answer_from_faq; account_access: send_password_reset, escalate_to_agent; other: escalate_to_agent, no_action.
Sentiment is not graded beyond being one of angry, frustrated, neutral, positive.`;
