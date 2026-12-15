// AI form helper in the admin area: the admin chats, Claude edits the form's draft through one tool (update_form).
// Needs the ANTHROPIC_API_KEY secret (Cloudflare dashboard > Workers > bfaworld > Settings > Variables and Secrets).
// It can only change the one form being edited (its draft); publishing is always a person's click. It has no access
// to website pages, other forms, submissions or settings.
import Anthropic from "@anthropic-ai/sdk";
import { store } from "./store.js";
import { FORM_SPEC, validate } from "./appforms.js";

const MODEL = "claude-opus-5-5";
const MAX_HISTORY_CHARS = 300000; // start a fresh conversation (the draft is kept) once a chat gets this long

const SYSTEM = `You are the form helper for Barrel Futurities of America (BFA), a barrel racing futurity association.
You help the BFA forms admin build and edit online forms (entries, memberships, sidepots, rider changes, stall and RV sign-ups,
incentive programs, information pages) in the forms section of bfaworld.com. The forms replace BFA's old JotForm app.

You can only change the one form being edited, and only its draft, by calling update_form with the complete new form.
The admin reviews the preview and clicks Publish themselves; you can't publish, and you can't see or edit website pages,
other forms, submissions or payments. If asked for any of that, say it isn't something you can do here.

How to work:
- Make the change the admin asks for, then reply in one to three short, plain sentences saying what you changed.
  The admin is busy and often on a phone. No Markdown headings, no code, no JSON in your reply.
- Never invent prices, dates, deadlines, rules, payout amounts or legal wording. Use the admin's own words and numbers.
  If something you need is missing (a price, a deadline, the choices for a question), build what you can and ask for the rest.
- When the admin pastes text from an old form or flyer, keep BFA's wording.
- Payment: amounts are in dollars. Card payment by Stripe and a processing fee are added automatically on any form that
  charges money; never add the processing fee yourself.
- Never change a question's "name" once the form exists unless asked: submissions are stored under those names.
- Use sensible question types: email for email, tel for phone, date for dates, quantity for "how many stalls" etc.,
  radio for pick-one, checkboxes for pick-any, "width": "half" for short side-by-side fields like first/last name.
- If update_form returns problems, fix them and call it again.

${FORM_SPEC}`;

const TOOLS = [{
  name: "update_form",
  description: "Replace the draft of the form being edited with this complete form definition (all fields, not just the changes). The admin sees the new draft in the preview.",
  input_schema: {
    type: "object",
    properties: { form: { type: "object", description: "The complete form definition, in the format described in the system prompt." } },
    required: ["form"],
  },
}];

export async function aiTurn(env, formId, userText, who) {
  if (!env.ANTHROPIC_API_KEY) return { error: "The AI helper isn't switched on yet: Kate needs to add the Anthropic API key in Cloudflare." };
  const s = store(env);
  const row = await s.appForm(formId);
  if (!row) return { error: "Form not found." };
  let history = await s.aiChat(formId);
  let restarted = false;
  if (JSON.stringify(history).length > MAX_HISTORY_CHARS) { history = []; restarted = true; }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let draft = row.draft;
  let changed = false;
  // The current draft goes with every message, because the admin can also edit the form by hand between messages.
  history.push({ role: "user", content: [{ type: "text",
    text: `Form id: ${formId}${row.live ? " (published; people may already have submitted)" : " (not published yet)"}\nCurrent draft:\n${JSON.stringify(draft)}\n\nMessage from ${who}:\n${String(userText).slice(0, 20000)}` }] });

  let reply = "";
  for (let step = 0; step < 6; step++) {
    let res;
    try {
      res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        system: SYSTEM,
        tools: TOOLS,
        messages: history,
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) return { error: "The Anthropic API key isn't working. Kate needs to check it in Cloudflare." };
      if (e instanceof Anthropic.RateLimitError) return { error: "The AI helper is busy. Please try again in a minute." };
      if (e instanceof Anthropic.APIError) { console.error("AI error", e.status, e.message); return { error: "The AI helper had a problem. Please try again." }; }
      throw e;
    }
    history.push({ role: "assistant", content: res.content });
    const text = res.content.filter(b => b.type === "text").map(b => b.text).join("\n").trim();
    if (text) reply = text;
    if (res.stop_reason === "refusal") { reply = "Sorry, I can't help with that one. Try rewording the request."; break; }
    if (res.stop_reason === "pause_turn") continue;
    const uses = res.content.filter(b => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || !uses.length) break;
    const results = [];
    for (const u of uses) {
      if (u.name !== "update_form") { results.push({ type: "tool_result", tool_use_id: u.id, is_error: true, content: "Unknown tool." }); continue; }
      const { def, errors } = validate(u.input?.form);
      if (errors.length) { results.push({ type: "tool_result", tool_use_id: u.id, is_error: true, content: "Not saved. Problems:\n- " + errors.join("\n- ") }); continue; }
      draft = def;
      changed = true;
      await s.saveDraft(formId, def, `AI helper for ${who}`);
      results.push({ type: "tool_result", tool_use_id: u.id, content: "Saved to the draft. The admin can see it in the preview." });
    }
    history.push({ role: "user", content: results });
  }
  // A conversation must end with an assistant turn before the next message; if the loop stopped after tool results, close it.
  if (history[history.length - 1].role === "user") history.push({ role: "assistant", content: [{ type: "text", text: reply || "Done." }] });
  await s.saveAiChat(formId, history);
  return { reply: reply || (changed ? "Done. Check the preview." : "OK."), changed, draft, restarted };
}

// The conversation as the admin sees it: their messages and the helper's replies.
export function visibleChat(history) {
  const out = [];
  for (const m of history) {
    if (!Array.isArray(m.content)) continue;
    if (m.role === "user") {
      const t = m.content.find(b => b.type === "text")?.text;
      if (t) out.push({ who: "you", text: t.replace(/^[\s\S]*?\nMessage from [^\n]*:\n/, "") });
    } else {
      const t = m.content.filter(b => b.type === "text").map(b => b.text).join("\n").trim();
      if (t) out.push({ who: "ai", text: t });
    }
  }
  return out;
}
