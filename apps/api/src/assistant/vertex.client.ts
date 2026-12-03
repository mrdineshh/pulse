import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { execFile } from 'child_process';
import { PrismaService } from '../prisma/prisma.service';
import { recordAiUsage, type AiPurpose } from '../system-health/ai-usage';

/** One turn of the conversation in the shape the model expects. */
export interface ModelContent {
  role: 'user' | 'model';
  parts: Array<{ text?: string; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: { name: string; response: Record<string, unknown> } }>;
}

export interface ModelRequest {
  systemInstruction: string;
  contents: ModelContent[];
  tools?: Array<{ functionDeclarations: unknown[] }>;
  /** Make the model call one of the tools before it may answer (it cannot reply from memory). */
  forceTool?: boolean;
  /** What the call is for, so its cost can be told apart (the assistant when left out). */
  purpose?: AiPurpose;
  /** How much the model may think first (0 = not at all). Thinking is billed like output, so small jobs turn it down. */
  thinkingBudget?: number;
  maxOutputTokens?: number;
}

export interface ModelReply {
  content: ModelContent;
  text: string;
  calls: Array<{ name: string; args: Record<string, unknown> }>;
}

/**
 * The language model behind the assistant: Gemini on Vertex AI, inside this project, so questions and the data used to answer them never
 * leave it. In Cloud Run it signs in as the service account (no key is stored anywhere). For local testing set ASSISTANT_TOKEN_COMMAND to a
 * command that prints an access token (for example "gcloud auth print-access-token").
 */
@Injectable()
export class VertexClient {
  private readonly logger = new Logger(VertexClient.name);
  private token: { value: string; expires: number } | null = null;
  private project: string | null = process.env.ASSISTANT_GCP_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? null;
  private readonly location = process.env.ASSISTANT_LOCATION ?? 'us-central1';
  readonly model = process.env.ASSISTANT_MODEL ?? 'gemini-2.5-flash';

  constructor(private readonly prisma: PrismaService) {}

  /** The server's own identity, asked of Cloud Run. A slow answer (a busy or just started instance) is given time and a second try. */
  private async metadata(path: string): Promise<string | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(`http://metadata.google.internal/computeMetadata/v1/${path}`, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5000) });
        return r.ok ? await r.text() : null;
      } catch (e) {
        // not on Google Cloud at all (the name does not resolve): no point asking again
        if (/ENOTFOUND|EAI_AGAIN/.test(String((e as { cause?: { code?: string } }).cause?.code ?? ''))) return null;
      }
    }
    return null;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 60_000) return this.token.value;
    const fromMetadata = await this.metadata('instance/service-accounts/default/token');
    if (fromMetadata) {
      const j = JSON.parse(fromMetadata) as { access_token: string; expires_in: number };
      this.token = { value: j.access_token, expires: Date.now() + j.expires_in * 1000 };
      return this.token.value;
    }
    const cmd = process.env.ASSISTANT_TOKEN_COMMAND;
    if (cmd) {
      const value = await new Promise<string>((resolve, reject) => {
        execFile(cmd, { shell: true, timeout: 20_000 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout).trim())));
      });
      if (value) {
        this.token = { value, expires: Date.now() + 40 * 60_000 };
        return value;
      }
    }
    throw new ServiceUnavailableException('The assistant is not set up on this server yet.');
  }

  private async projectId(): Promise<string> {
    if (!this.project) this.project = (await this.metadata('project/project-id')) ?? null;
    if (!this.project) throw new ServiceUnavailableException('The assistant is not set up on this server yet.');
    return this.project;
  }

  async generate(req: ModelRequest): Promise<ModelReply> {
    const project = await this.projectId();
    const url = `https://${this.location}-aiplatform.googleapis.com/v1/projects/${project}/locations/${this.location}/publishers/google/models/${this.model}:generateContent`;
    const body = JSON.stringify({
      systemInstruction: { role: 'system', parts: [{ text: req.systemInstruction }] },
      contents: req.contents,
      ...(req.tools?.length ? { tools: req.tools, toolConfig: { functionCallingConfig: { mode: req.forceTool ? 'ANY' : 'AUTO' } } } : {}),
      generationConfig: { temperature: 0.3, maxOutputTokens: req.maxOutputTokens ?? 12000, thinkingConfig: { thinkingBudget: req.thinkingBudget ?? Number(process.env.ASSISTANT_THINKING ?? 2048) } },
    });
    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        // a slow or dropped connection to the model: try once more, then say so politely
        if (e instanceof ServiceUnavailableException) throw e;
        lastStatus = 0;
        continue;
      }
      lastStatus = res.status;
      if (res.ok) {
        const j = (await res.json()) as { candidates?: Array<{ content?: ModelContent; finishReason?: string }>; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } };
        // what this call used, for the cost shown in System Health (never allowed to fail the call)
        void recordAiUsage(this.prisma, req.purpose ?? 'assistant', j.usageMetadata?.promptTokenCount ?? 0, (j.usageMetadata?.candidatesTokenCount ?? 0) + (j.usageMetadata?.thoughtsTokenCount ?? 0));
        const content = j.candidates?.[0]?.content ?? { role: 'model' as const, parts: [] };
        const parts = content.parts ?? [];
        return {
          content: { role: 'model', parts },
          text: parts.filter((p) => !(p as { thought?: boolean }).thought).map((p) => p.text ?? '').join(''),
          calls: parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall!.name, args: p.functionCall!.args ?? {} })),
        };
      }
      if (res.status === 401) this.token = null;
      if (res.status !== 429 && res.status !== 503 && res.status !== 401) break;
      await new Promise((r) => setTimeout(r, 1200));
    }
    this.logger.warn(`The model answered ${lastStatus}`);
    throw new ServiceUnavailableException('The assistant could not answer just now. Please try again in a moment.');
  }
}
