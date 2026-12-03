import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { bestMatches, departmentWords, normalise } from '../assistant/fuzzy';

export type AliasKind = 'department' | 'person';
const CACHE_MS = 60_000;

/**
 * Names that people use and the assistant should understand ("ps" for GCP-Pre-sales, "boss" for a person). Admins add them, usually in one click
 * from a question the assistant missed. They are checked before any guessing.
 */
@Injectable()
export class AliasesService {
  private cache = new Map<string, { targetId: string; targetLabel: string }>();
  private loadedAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  private async load() {
    if (Date.now() - this.loadedAt < CACHE_MS) return;
    const rows = await this.prisma.entityAlias.findMany();
    this.cache = new Map(rows.map((r) => [`${r.kind}|${r.alias}`, { targetId: r.targetId, targetLabel: r.targetLabel }]));
    this.loadedAt = Date.now();
  }

  /** The department or person an admin taught for these words, if any. */
  async lookup(kind: AliasKind, typed: string): Promise<{ targetId: string; targetLabel: string } | null> {
    try {
      await this.load();
      const plain = normalise(typed);
      const stripped = kind === 'department' ? departmentWords(typed) : plain;
      return this.cache.get(`${kind}|${plain}`) ?? (stripped ? this.cache.get(`${kind}|${stripped}`) : undefined) ?? null;
    } catch {
      return null; // a missing teaching must never stop an answer
    }
  }

  async list() {
    const rows = await this.prisma.entityAlias.findMany({ orderBy: [{ kind: 'asc' }, { alias: 'asc' }] });
    const makers = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } });
    const by = new Map(makers.map((m) => [m.id, m.fullName]));
    return rows.map((r) => ({ id: r.id, kind: r.kind, alias: r.alias, target_id: r.targetId, target_label: r.targetLabel, created_at: r.createdAt, created_by: r.createdById ? by.get(r.createdById) ?? null : null }));
  }

  /** Validates the whole request before anything is saved: kind, a sensible alias, a target that really exists, and no duplicate. */
  async create(input: { kind: string; alias: string; targetId: string }, userId: string) {
    if (input.kind !== 'department' && input.kind !== 'person') throw new BadRequestException('Choose department or person.');
    const alias = normalise(input.alias);
    if (alias.length < 2 || alias.length > 60) throw new BadRequestException('The name must be 2 to 60 letters or digits.');
    let label: string | null = null;
    if (input.kind === 'department') {
      const d = await this.prisma.department.findUnique({ where: { id: input.targetId }, select: { name: true } });
      label = d?.name ?? null;
      if (d && normalise(d.name) === alias) throw new BadRequestException('That is already the department name: nothing to teach.');
    } else {
      const u = await this.prisma.user.findUnique({ where: { id: input.targetId }, select: { fullName: true } });
      label = u?.fullName ?? null;
    }
    if (!label) throw new NotFoundException(`That ${input.kind} does not exist.`);
    const taken = await this.prisma.entityAlias.findUnique({ where: { kind_alias: { kind: input.kind, alias } } });
    if (taken) throw new ConflictException(`"${alias}" already means ${taken.targetLabel}.`);
    const row = await this.prisma.entityAlias.create({ data: { kind: input.kind, alias, targetId: input.targetId, targetLabel: label, createdById: userId } });
    this.loadedAt = 0;
    return { id: row.id, kind: row.kind, alias: row.alias, target_id: row.targetId, target_label: row.targetLabel };
  }

  async remove(id: string) {
    await this.prisma.entityAlias.delete({ where: { id } }).catch(() => {
      throw new NotFoundException('That name is already gone.');
    });
    this.loadedAt = 0;
    return { success: true };
  }

  /** People and departments an admin can point a name at. */
  async targets(kind: string, q: string) {
    const text = (q ?? '').trim();
    if (kind === 'department') {
      const all = await this.prisma.department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
      const hits = text ? bestMatches(text, all, (d) => d.name, { threshold: 0.4, limit: 12 }).map((m) => m.item) : all.slice(0, 12);
      return hits.map((d) => ({ id: d.id, label: d.name }));
    }
    const all = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, fullName: true, email: true, avatarUrl: true }, orderBy: { fullName: 'asc' }, take: 800 });
    const hits = text ? bestMatches(text, all, (u) => [u.fullName, u.email.split('@')[0]], { threshold: 0.45, limit: 12 }).map((m) => m.item) : all.slice(0, 12);
    return hits.map((u) => ({ id: u.id, label: u.fullName, sublabel: u.email, avatar_url: u.avatarUrl }));
  }
}
