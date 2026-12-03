import { prisma } from '@/lib/db';
import { SETTING_KEYS } from '@/lib/constants';
import { deathDeclarationSchema, type DeathDeclaration } from '@/lib/rescue';

/**
 * NDRRMA's notice declaring the persons missing since the flood dead, or null where
 * none has been loaded. A record that does not match the schema is not shown at all.
 */
export async function getDeathDeclaration(): Promise<DeathDeclaration | null> {
  const setting = await prisma.setting.findUnique({
    where: { key: SETTING_KEYS.deathDeclaration },
  });
  const parsed = deathDeclarationSchema.safeParse(setting?.value);
  return parsed.success ? parsed.data : null;
}
