# Roles

Employee, Manager, Head of Department, Management, Viewer and Admin. New people start as Employees and choose their department at first sign-in.

## Viewer (added 2026-12-01)

- Sees everything outside the Admin console, in every department. Permissions are fixed (`VIEWER_PERMISSIONS` in `packages/shared-types/src/rbac.ts`); extra permissions given to the person are ignored and the role cannot be edited.
- Changes nothing. The sign-in guard refuses every request that is not a read, except: own name and picture, alert choices, marking notifications read or cleared, finishing the welcome set-up, asking the assistant, previewing or downloading a report, sending a bug report, and what the app records by itself (`apps/api/src/common/view-only.ts`, tested against every route).
- Stands alone: no other role, not scored, no manager and no reports, heads no department, cannot be given tasks, calls or thanks, left out of people pickers, team lists and team notices. Mail buttons from earlier tasks do nothing.
- Given by an admin (Admin, Users, the person, Organisation-wide access). Replaces every other role; refused while the person has open tasks or is an Admin. Removing it makes them an Employee again. Any other role is refused until Viewer is removed (Admin replaces it).

## Requests page

Settings shows Requests only to people holding `task.review` or `task.delete` in the role they are viewing as. An employee who gave a task to a colleague still answers its requests from the notification.
