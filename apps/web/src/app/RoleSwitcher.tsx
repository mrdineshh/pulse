import { useSessionStore } from '../lib/auth/session-store';
import { roleLabel } from '@taskapp/shared-types';
import { useSetActiveRole } from '../features/settings/hooks';
import { resolveActiveRoleName } from '../lib/auth/roles';
import { NeuSelect } from '../components/NeuSelect';

/**
 * Role toggle — only rendered when the user actually holds
 * more than one role; switching reframes nav/dashboard content only, never permissions.
 */
export function RoleSwitcher() {
  const currentUser = useSessionStore((s) => s.currentUser);
  const setActiveRole = useSetActiveRole();
  if (!currentUser || !Array.isArray(currentUser.roles) || currentUser.roles.length <= 1) return null;

  const activeName = resolveActiveRoleName(currentUser);
  const activeId = currentUser.roles.find((r) => r.name === activeName)?.id ?? '';

  return (
    <div className="stack" style={{ gap: 6 }}>
      <b className="small">Viewing as</b>
      <NeuSelect
        value={activeId}
        onChange={(v) => setActiveRole.mutate(v)}
        disabled={setActiveRole.isPending}
        options={currentUser.roles.map((role) => ({
          value: role.id,
          label: roleLabel(role.name),
        }))}
        style={{ width: '100%' }}
      />
    </div>
  );
}
