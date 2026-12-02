import path from 'node:path';
import { z } from 'zod';
import { applyChanges, changeSchema, type Change, type TokenSet } from '../shared/model.js';
import { normalize } from '../shared/normalize.js';
import { checkComponentName, runRules } from '../shared/rules.js';
import type { Project } from '../shared/project.js';
import { atomicWrite, readPrivate } from './files.js';
import { StudioError } from './store.js';
import { t } from '../shared/i18n.js';
import { prompts } from './prompts.js';
import { notConnected, type AccountClient, type OffReason, type Origin } from './account.js';

// Assistant du projet : il explique et propose, il n'écrit jamais. Une
// proposition devient un brouillon côté navigateur, puis diff et validation
// humaine comme toute autre modification. Le modèle est appelé par le
// serveur DS-Studio (relais, lot 3) avec le compte connecté : aucune clé sur
// le poste. Le modèle par défaut est annoncé au serveur, qui impose le sien.
export const DEFAULT_MODEL = 'deepseek/deepseek-v4.1-flash-1017';

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
  date: string;
  proposal?: { reason: string; changes: Change[] };
  usage?: { prompt: number; completion: number };
}
/** Longueur gardée d'un message de la conversation, en caractères. */
export const MAX_MESSAGE_CHARS = 20_000;
// Marque de coupe traduite à l'appel (langue de l'interface).
const cut = () => '\n\n' + t('server.assistant.cut');
// Un message plus long est coupé, à l'écriture comme à la relecture : refusé à
// la relecture seule, il rendait toute la conversation illisible (revue du
// 2026-11-13, n° 11), y compris celles déjà enregistrées ainsi.
const clip = (text: string) => {
  if (text.length <= MAX_MESSAGE_CHARS) return text;
  const mark = cut();
  return text.slice(0, MAX_MESSAGE_CHARS - mark.length) + mark;
};
const messageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().transform(clip),
  date: z.string(),
  proposal: z.object({ reason: z.string(), changes: z.array(changeSchema) }).optional(),
  usage: z.object({ prompt: z.number(), completion: z.number() }).optional(),
});
export const chatSchema = z.object({ message: z.string().trim().min(1).max(4000) }).strict();

// Sélection Figma résumée par le plugin (lecture seule). Donnée non fiable et
// bornée ; elle n'arrive que si Romain a coché son envoi dans le plugin.
// Valeur numérique : `v` en px, `var` = variable liée, null = saisie à la main.
const valueSchema = z.object({ v: z.number().finite(), var: z.string().max(120).nullable() }).strict();
const selectionNodeSchema = z
  .object({
    name: z.string().max(120),
    type: z.string().max(40),
    depth: z.number().int().min(0).max(6),
    size: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    gap: valueSchema.optional(),
    padding: z.tuple([valueSchema, valueSchema, valueSchema, valueSchema]).optional(),
    radius: valueSchema.optional(),
    fills: z
      .array(z.object({ hex: z.string().regex(/^#[0-9a-f]{6}$/), var: z.string().max(120).nullable() }).strict())
      .max(8)
      .optional(),
    text: z
      .object({
        size: valueSchema.optional(),
        family: z.string().max(80).optional(),
        style: z.string().max(80).optional(),
        content: z.string().max(80).optional(),
      })
      .strict()
      .optional(),
    component: z.string().max(240).optional(),
  })
  .strict();
export type SelectionNode = z.infer<typeof selectionNodeSchema>;
export const askSchema = z
  .object({
    message: z.string().trim().min(1).max(4000),
    history: z
      .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(8000) }).strict())
      .max(10)
      .default([]),
    selection: z
      .object({ file: z.string().max(200), nodes: z.array(selectionNodeSchema).min(1).max(60) })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type AskRequest = z.infer<typeof askSchema>;

// Écarts mécaniques de la sélection, mêmes seuils que les règles de l'atelier :
// le modèle part de faits, pas de son impression.
export function selectionFindings(nodes: SelectionNode[]) {
  const out: string[] = [];
  const say = prompts().selection;
  for (const n of nodes) {
    const spacing: [string, z.infer<typeof valueSchema> | undefined][] = [
      ['gap', n.gap],
      ...(n.padding ?? []).map((p, i) => [say.sides[i], p] as [string, typeof p]),
    ];
    for (const [label, s] of spacing)
      if (s && !s.var && ![0, 2].includes(s.v) && s.v % 4 !== 0)
        out.push(say.offGrid(n.name, label, s.v, Math.max(4, Math.round(s.v / 4) * 4)));
    for (const f of n.fills ?? []) if (!f.var) out.push(say.rawFill(n.name, f.hex));
    const size = n.text?.size;
    if (size && size.v < 12) out.push(say.smallText(n.name, size.v));
    if (size && !size.var) out.push(say.rawSize(n.name, size.v));
    if (n.type === 'COMPONENT' || n.type === 'COMPONENT_SET')
      for (const issue of checkComponentName(n.name).issues) out.push(`${n.name} : ${issue}`);
  }
  return [...new Set(out)].slice(0, 40);
}

export interface AssistantOptions {
  /** Compte DS-Studio de l'app ; absent : agent et Mur indisponibles. */
  account?: AccountClient;
  model?: string;
}
// État des panneaux (agent, Mur, plugin), et compte exigé avant un appel. Hors
// ligne, l'appel part quand même : c'est lui qui constate le retour du réseau.
export const assistantStatus = (options: AssistantOptions): { enabled: boolean; reason: OffReason | null } =>
  options.account?.enabled() ?? { enabled: false, reason: 'account' };
export function requireAccount(options: AssistantOptions): AccountClient {
  if (!options.account || assistantStatus(options).reason === 'account') throw new StudioError(notConnected(), 503);
  return options.account;
}

// Outil décrit dans la langue de l'interface : construit à l'appel.
const proposeTool = () => ({
  type: 'function',
  function: {
    name: 'propose_changes',
    description: prompts().tool.description,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['reason', 'changes'],
      properties: {
        reason: { type: 'string', description: prompts().tool.reason },
        changes: {
          type: 'array',
          minItems: 1,
          maxItems: 30,
          description: prompts().tool.changes,
          items: { type: 'object' },
        },
      },
    },
  },
});

function systemPrompt(project: Project, name: string, set: TokenSet) {
  const tokens = Object.entries(set.tokens)
    .map(([k, t]) => `${k} [${t.$type}, ${t.$collection}] ${Object.entries(t.$values).map(([m, v]) => `${m}=${v}`).join(' ')}`)
    .join('\n');
  const findings = runRules(set).map((f) => `- ${f.key}${f.mode ? '@' + f.mode : ''} : ${f.message}`);
  const components = Object.entries(set.components ?? {}).map(
    ([n, c]) => `- ${n} (${c.status}) ${Object.entries(c.props).map(([p, v]) => `${p}=${v?.join('|')}`).join(' ')}`,
  );
  const say = prompts().lenny;
  return [
    say.identity(name),
    say.role,
    say.practices,
    say.noChanges,
    say.style,
    say.tone,
    project.doctrine && say.doctrine(project.doctrine),
    project.ideas && say.ideas(project.ideas),
    say.modes(JSON.stringify(set.modes)),
    say.tokens(tokens),
    findings.length ? say.findings(findings.join('\n')) : say.noFindings,
    components.length ? say.components(components.join('\n')) : say.noComponents,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export class Assistant {
  private queue: Promise<unknown> = Promise.resolve();
  private file: string;
  constructor(
    directory: string,
    private options: AssistantOptions,
  ) {
    this.file = path.join(directory, 'assistant.json');
  }
  get status() {
    return { ...assistantStatus(this.options), model: this.options.model ?? DEFAULT_MODEL };
  }
  async history(): Promise<AssistantMessage[]> {
    try {
      return z.array(messageSchema).parse(JSON.parse(await readPrivate(this.file, 2_000_000)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      // Code lu par le client (Assistant.tsx) : le texte suit la langue.
      throw new StudioError(t('server.assistant.unreadable'), 500, 'conversation-unreadable');
    }
  }
  private save(messages: AssistantMessage[]) {
    return atomicWrite(this.file, JSON.stringify(messages.slice(-60), null, 2) + '\n');
  }
  reset() {
    return this.serial(() => this.save([]));
  }
  private serial<T>(work: () => Promise<T>) {
    const run = this.queue.then(work);
    this.queue = run.catch(() => {});
    return run;
  }
  chat(message: string, context: { project: Project; name: string; set: TokenSet }) {
    return this.serial(async () => {
      requireAccount(this.options);
      const history = await this.history();
      const question: AssistantMessage = { role: 'user', content: message, date: new Date().toISOString() };
      const reply = await this.complete(context, [...history, question]);
      await this.save([...history, question, reply]);
      return [question, reply];
    });
  }
  // Question posée depuis le plugin Figma : réponse en texte seulement (pas
  // d'outil, donc pas de proposition), rien d'enregistré ici, la conversation
  // vit dans le plugin.
  async ask(request: AskRequest, context: { project: Project; name: string; set: TokenSet }) {
    requireAccount(this.options);
    const findings = request.selection ? selectionFindings(request.selection.nodes) : [];
    const say = prompts().figma;
    const figma = [
      say.context,
      request.selection ? say.selection(request.selection.file, JSON.stringify(request.selection.nodes)) : say.noSelection,
      findings.length ? say.findings(findings.map((f) => `- ${f}`).join('\n')) : request.selection && say.noFindings,
    ];
    const body = {
      model: this.options.model ?? DEFAULT_MODEL,
      messages: [
        { role: 'system', content: [systemPrompt(context.project, context.name, context.set), ...figma].filter(Boolean).join('\n\n') },
        ...request.history.slice(-8),
        { role: 'user', content: request.message },
      ],
      // Réflexion du modèle comprise dans la limite : assez de marge pour répondre.
      max_tokens: 8000,
    };
    const data = await callRelay(this.options, body, 'assistant');
    const reply = (data.choices?.[0]?.message?.content ?? '').trim();
    if (!reply) throw new StudioError(t('server.assistant.empty'), 502);
    return {
      reply,
      findings,
      usage: data.usage && { prompt: data.usage.prompt_tokens ?? 0, completion: data.usage.completion_tokens ?? 0 },
    };
  }
  /** Appel direct au relais (agent du dépôt, G6) : même compte, même modèle, débité comme l'assistant, rien d'enregistré. */
  relay(body: Record<string, unknown>) {
    return callRelay(this.options, { ...body, model: this.options.model ?? DEFAULT_MODEL }, 'assistant');
  }
  private async complete(
    context: { project: Project; name: string; set: TokenSet },
    messages: AssistantMessage[],
  ): Promise<AssistantMessage> {
    const body = {
      model: this.options.model ?? DEFAULT_MODEL,
      messages: [
        { role: 'system', content: systemPrompt(context.project, context.name, context.set) },
        ...messages.slice(-20).map((m) => ({ role: m.role, content: m.content || m.proposal?.reason || '' })),
      ],
      tools: [proposeTool()],
      // Réflexion comprise : 4000 coupait la réponse dès 5 écarts (Devonia, recette).
      max_tokens: 16000,
    };
    // Le modèle rend parfois un tour vide (ni texte ni proposition, vu en
    // recette sur Devonia) : un second essai, puis un message clair.
    let data = await callRelay(this.options, body, 'assistant');
    const empty = (d: Completion) => {
      const m = d.choices?.[0]?.message;
      return !m?.content?.trim() && !m?.tool_calls?.some((c) => c.function?.name === 'propose_changes');
    };
    if (empty(data)) data = await callRelay(this.options, body, 'assistant');
    const choice = data.choices?.[0]?.message;
    if (!choice) throw new StudioError(t('server.assistant.empty'), 502);
    const reply: AssistantMessage = {
      role: 'assistant',
      content: (choice.content ?? '').trim(),
      date: new Date().toISOString(),
      usage: data.usage && { prompt: data.usage.prompt_tokens ?? 0, completion: data.usage.completion_tokens ?? 0 },
    };
    const call = choice.tool_calls?.find((c) => c.function?.name === 'propose_changes');
    if (call) {
      const proposal = parseProposal(call.function.arguments, context.set);
      if ('error' in proposal)
        reply.content = `${reply.content}\n\n${t('server.assistant.discarded', { error: proposal.error ?? '' })}`.trim();
      else reply.proposal = proposal;
    }
    if (data.choices?.[0]?.finish_reason === 'length' && !reply.proposal)
      reply.content = t('server.assistant.tooLong');
    if (!reply.content && !reply.proposal) reply.content = t('server.assistant.noReply');
    reply.content = clip(reply.content);
    return reply;
  }
}

// La proposition du modèle est une donnée non fiable : schéma, puis essai à
// blanc sur le jeu courant. Rien n'est écrit.
export function parseProposal(raw: string, set: TokenSet) {
  try {
    const parsed = z
      .object({ reason: z.string().max(1000), changes: z.array(changeSchema).min(1).max(30) })
      .parse(JSON.parse(raw));
    // Mêmes corrections de forme que le Mur des DA (ex. "16" → 16 pour une taille).
    const changes = parsed.changes.flatMap((c) => normalize(c, set));
    applyChanges(set, changes);
    return { reason: parsed.reason, changes };
  } catch (e) {
    if (!(e instanceof z.ZodError)) return { error: (e as Error).message.slice(0, 200) };
    const issue = e.issues[0];
    const detail = issue ? t('server.assistant.formatDetail', { path: issue.path.join('.') || t('server.assistant.root'), message: issue.message }) : '';
    return { error: t('server.assistant.formatInvalid', { detail }).slice(0, 200) };
  }
}

interface Completion {
  choices?: {
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      tool_calls?: { function: { name: string; arguments: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}
// Relais du serveur DS-Studio : corps OpenRouter transmis tel quel, réponse
// telle quelle ; refus (402, 429, 503), panne (502) et réseau coupé remontent
// avec le message du serveur (account.ts).
export function callRelay(options: AssistantOptions, body: unknown, origin: Origin): Promise<Completion> {
  return requireAccount(options).relay<Completion>(body, origin);
}
