import type { PrismaService } from '../prisma/prisma.service';

/** Tiny remembered values for the monitoring jobs (when the digest last went out, how many analyses were used today). */
export async function getState<T>(prisma: PrismaService, key: string, fallback: T): Promise<T> {
  const row = await prisma.systemHealthState.findUnique({ where: { key } });
  return row ? (row.value as unknown as T) : fallback;
}

export async function setState(prisma: PrismaService, key: string, value: unknown): Promise<void> {
  const json = JSON.parse(JSON.stringify(value));
  await prisma.systemHealthState.upsert({ where: { key }, create: { key, value: json }, update: { value: json } });
}
