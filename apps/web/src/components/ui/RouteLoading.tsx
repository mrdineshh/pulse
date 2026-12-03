import { ContentLoader } from './ContentLoader';

/**
 * While a page's code is being fetched. It sits in the page area (it never covers anything), appears only after a short wait and fades
 * in, so on a normal connection nobody sees it. Moving between pages keeps the old page on screen until the new one is ready, so this is
 * only seen the very first time a rarely used page is opened on a slow connection.
 */
export function RouteFallback() {
  return <ContentLoader />;
}
