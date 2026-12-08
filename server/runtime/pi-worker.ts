import type { ProjectMeta, TimelineEvent } from "../../shared/types.js";

export interface PiStepInput {
  project: ProjectMeta;
  recentEvents: TimelineEvent[];
  tokenAccount?: {
    provider: string;
    baseUrl: string | null;
    defaultModel: string;
    apiKey: string;
  } | null;
  triggerReason: string;
  onActivity: (title: string, status: "running" | "succeeded" | "failed", detail?: string) => Promise<void>;
}

export interface PiStepResult {
  replyText: string;
  summary: string;
  briefPatch?: string;
  nextStep: string;
  outcome: "continue" | "needs_human" | "done";
  question?: {
    prompt: string;
    detail?: string;
    options?: { id: string; label: string; description?: string }[];
  };
  tokensUsed: number;
}

const SYSTEM_PROMPT = `You are the lightweight autonomous project strategist running inside Melancholy v2.
Your job is to push an idea or project forward in one bounded, high-leverage step without wasting tokens.
Always respond with a single valid JSON object (no markdown fences) matching:
{
  "replyText": "Concise markdown explanation of what you investigated or drafted in this step.",
  "summary": "A crisp one-line progress summary (<= 80 chars) for the Clear project list.",
  "briefPatch": "Optional updated markdown project brief (include when creating/refining the spec).",
  "nextStep": "Concrete next bounded milestone for the following auto-drive pass.",
  "outcome": "continue | needs_human | done",
  "question": {
    "prompt": "Only when outcome === 'needs_human': one sharp decision question.",
    "detail": "Short context for the decision.",
    "options": [{"id": "opt1", "label": "Option A"}, {"id": "opt2", "label": "Option B"}]
  }
}`;

function parseStructured(raw: string, fallbackTitle: string): Omit<PiStepResult, "tokensUsed"> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(cleaned) as Partial<PiStepResult>;
    const outcome =
      parsed.outcome === "needs_human" || parsed.outcome === "done"
        ? parsed.outcome
        : "continue";
    return {
      replyText: typeof parsed.replyText === "string" && parsed.replyText.trim()
        ? parsed.replyText.trim()
        : cleaned || `Completed step for ${fallbackTitle}.`,
      summary: typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 120)
        : `Updated plan for ${fallbackTitle}`,
      briefPatch: typeof parsed.briefPatch === "string" && parsed.briefPatch.trim()
        ? parsed.briefPatch.trim()
        : undefined,
      nextStep: typeof parsed.nextStep === "string" && parsed.nextStep.trim()
        ? parsed.nextStep.trim()
        : "Review brief and execute next milestone",
      outcome,
      question:
        outcome === "needs_human" && parsed.question?.prompt
          ? parsed.question
          : undefined,
    };
  } catch {
    const firstLine = cleaned.split("\n").find((l) => l.trim()) || `Progressed ${fallbackTitle}`;
    return {
      replyText: cleaned || `Completed initial analysis for ${fallbackTitle}.`,
      summary: firstLine.replace(/^#+\s*/, "").slice(0, 100),
      nextStep: "Review output and continue",
      outcome: "continue",
    };
  }
}

function buildMockStep(input: PiStepInput): PiStepResult {
  const isFirst = !input.project.brief.trim();
  const hasHumanNudge = input.recentEvents.some((e) => e.kind === "human");
  if (isFirst) {
    return {
      replyText: `Drafted an initial 1-page brief for **${input.project.title}** and identified the first concrete milestone.\n\n- Scope defined and broken into bounded steps\n- Ready to proceed or link a Git repository for machine execution`,
      summary: "Brief drafted · awaiting direction or repo link",
      briefPatch: `# ${input.project.title}\n\n## Goal\nShip a focused first iteration of ${input.project.title}.\n\n## Next Milestones\n1. Validate core scope & constraints\n2. Build minimal end-to-end prototype\n3. Verify and ship`,
      nextStep: "Confirm scope and link repository if coding is required",
      outcome: "needs_human",
      question: {
        prompt: `How should we advance "${input.project.title}" next?`,
        detail: "Choose whether to keep refining on this server or assign to a coding machine.",
        options: [
          { id: "refine", label: "Refine plan & research" },
          { id: "build", label: "Ready for coding machine" },
          { id: "pause", label: "Pause for now" },
        ],
      },
      tokensUsed: 420,
    };
  }
  return {
    replyText: `Processed ${hasHumanNudge ? "latest feedback" : "scheduled step"} for **${input.project.title}** (${input.triggerReason}). Updated the plan and verified next step.`,
    summary: `Step complete · next: ${input.project.nextStep || "verify milestone"}`.slice(0, 100),
    nextStep: "Continue implementation and verify results",
    outcome: "continue",
    tokensUsed: 380,
  };
}

export async function runLightweightPiStep(input: PiStepInput): Promise<PiStepResult> {
  await input.onActivity("Preparing lightweight step", "running", input.triggerReason);

  if (process.env.PI_MODE === "mock" || !input.tokenAccount) {
    if (!input.tokenAccount && process.env.PI_MODE !== "mock") {
      await input.onActivity(
        "No LLM token account configured",
        "succeeded",
        "Running local heuristic brief bootstrap until an LLM key is added in /resources.",
      );
    } else {
      await input.onActivity("Analyzing project context (mock)", "succeeded");
    }
    return buildMockStep(input);
  }

  const { provider, baseUrl, defaultModel, apiKey } = input.tokenAccount;
  const userContent = [
    `Project title: ${input.project.title}`,
    `Trigger: ${input.triggerReason}`,
    `Repo URL: ${input.project.repoUrl || "none (pure idea / lightweight)"}`,
    `Current brief:\n${input.project.brief || "(empty — draft a crisp brief!)"}`,
    `Current next step: ${input.project.nextStep || "(not set)"}`,
    `Recent timeline:\n${input.recentEvents
      .slice(-10)
      .map((e) => `[${e.kind}] ${e.authorName}: ${e.text}`)
      .join("\n")}`,
  ].join("\n\n");

  await input.onActivity(`Calling ${provider} (${defaultModel})`, "running");

  try {
    if (provider === "anthropic") {
      const endpoint = (baseUrl || "https://api.anthropic.com").replace(/\/$/, "") + "/v1/messages";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: defaultModel || "claude-sonnet-4-5",
          max_tokens: 1600,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: userContent }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}`);
      const data = (await res.json()) as {
        content?: { type: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = (data.content || [])
        .filter((c) => c.type === "text" && c.text)
        .map((c) => c.text)
        .join("\n");
      const tokensUsed = (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0);
      await input.onActivity(`Calling ${provider} (${defaultModel})`, "succeeded", `${tokensUsed} tokens`);
      return { ...parseStructured(text, input.project.title), tokensUsed };
    }

    const defaultBase =
      provider === "openrouter"
        ? "https://openrouter.ai/api/v1"
        : provider === "deepseek"
          ? "https://api.deepseek.com/v1"
          : "https://api.openai.com/v1";
    const endpoint = (baseUrl || defaultBase).replace(/\/$/, "") + "/chat/completions";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: defaultModel || "gpt-4.1-mini",
        temperature: 0.2,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userContent },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM API HTTP ${res.status}`);
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content || "";
    const tokensUsed =
      data.usage?.total_tokens ||
      (data.usage?.prompt_tokens || 0) + (data.usage?.completion_tokens || 0);
    await input.onActivity(`Calling ${provider} (${defaultModel})`, "succeeded", `${tokensUsed} tokens`);
    return { ...parseStructured(text, input.project.title), tokensUsed };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await input.onActivity(`Calling ${provider} (${defaultModel})`, "failed", message);
    throw err;
  }
}
