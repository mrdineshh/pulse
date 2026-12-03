import { appChoose } from '../components/ConfirmHost';

export type RemoveChoice = 'keep' | 'none';

/**
 * Asked whenever a manager, head or admin deletes or archives a task (or approves such a request): in the same pop-up they choose whether the
 * person keeps the marks for the work already done, or the task goes without marks. Resolves null when they cancel.
 */
export async function askRemoveTask(opts: { title: string; message: string; deleting?: boolean }): Promise<RemoveChoice | null> {
  const v = await appChoose({
    title: opts.title,
    message: `${opts.message} Keep the marks for the days already worked?`,
    choices: [
      { value: 'keep', label: opts.deleting ? 'Delete, keep the marks' : 'Archive, keep the marks', tone: 'primary' },
      { value: 'none', label: opts.deleting ? 'Delete without marks' : 'Archive without marks', tone: 'danger' },
    ],
  });
  return v === 'keep' || v === 'none' ? v : null;
}
