# Roles

Six roles: Employee, Manager, Head of Department, Management, Viewer and Admin. New people start as Employees and choose their department at first sign-in.

Employee, Manager and Head of Department are held **per department** (a person can be Manager in one and Employee in another). Management, Viewer and Admin cover the whole company.

## Who can do what (default settings; an admin can change role permissions)

| Action | Employee | Manager | Head | Management | Viewer | Admin |
|---|---|---|---|---|---|---|
| See tasks | Yes | Yes | Yes | All | All | All |
| Create and edit tasks | For themselves | Own department | Own department | No | No | All |
| Give a task to someone else (after it has an owner) | No | Yes | Yes | No | No | Yes |
| Complete a task | Own, directly | Yes | Yes | No | No | Yes |
| Approve work, give marks, answer requests | Only for tasks they gave to others | Yes, not their own | Yes, also their own | No | No | Yes |
| Type in time for a task counted in hours | Own, saved at once | Yes | Yes | No | No | Yes |
| Archive or delete | Ask a manager | Yes | Yes | No | No | Yes |
| Reports | No | Yes | Yes | See, build, download | See, download | Yes |
| Users, departments, rules and settings | No | No | No | No | No | Yes |
| Gets a score | Yes | No | No | No | No | No |

- Sending a task for review is **optional**: the person doing it can mark it Completed directly.
- Once completed, only a manager or higher can reopen a task.
- A person with no manager chosen by an admin reports to the Head of their department, otherwise a Manager in it.
- An admin can add or block single permissions for one person, suspend or deactivate them. The last active Admin cannot be removed.

## Viewer (added 2026-12-01)

- Sees everything outside the Admin console, in every department. Permissions are fixed (`VIEWER_PERMISSIONS` in `packages/shared-types/src/rbac.ts`); extra permissions given to the person are ignored and the role cannot be edited.
- Changes nothing. The sign-in guard refuses every request that is not a read, except: own name and picture, alert choices, marking notifications read or cleared, finishing the welcome set-up, asking the assistant, previewing or downloading a report, sending a bug report, and what the app records by itself (`apps/api/src/common/view-only.ts`, tested against every route).
- Stands alone: no other role, not scored, no manager and no reports, heads no department, cannot be given tasks, calls or thanks, left out of people pickers, team lists and team notices. Mail buttons from earlier tasks do nothing.
- Given by an admin (Admin, Users, the person, Organisation-wide access). Replaces every other role; refused while the person has open tasks or is an Admin. Removing it makes them an Employee again. Any other role is refused until Viewer is removed (Admin replaces it).

## Requests page

Settings shows Requests only to people holding `task.review` or `task.delete` in the role they are viewing as. An employee who gave a task to a colleague still answers its requests from the notification.
