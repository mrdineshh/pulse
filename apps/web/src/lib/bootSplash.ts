/**
 * The page starts with a still logo drawn by plain HTML (see index.html), so the window is never blank while the app's code is
 * arriving. Once the app has something real to show, this fades it away and removes it.
 */
export function hideBootSplash() {
  const el = document.getElementById('boot-splash');
  if (!el || el.dataset.leaving) return;
  el.dataset.leaving = '1';
  el.classList.add('boot-splash-leave');
  window.setTimeout(() => el.remove(), 320);
}
