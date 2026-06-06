/** robots.txt 检查器（fetcher 与 discoverer 共用）。 */
import robotsParserImport from 'robots-parser';

export interface RobotsChecker {
  isAllowed(url: string, ua?: string): boolean | undefined;
}

type RobotsParserFn = (url: string, robotsTxt: string) => RobotsChecker;

// robots-parser 是 CJS 包，NodeNext 下类型解析为命名空间，这里解包为可调用函数
const robotsParser: RobotsParserFn =
  (robotsParserImport as unknown as { default?: RobotsParserFn }).default ??
  (robotsParserImport as unknown as RobotsParserFn);

export const ROBOTS_UA = 'docsdl';

export function createRobotsChecker(baseUrl: string, robotsTxt: string): RobotsChecker {
  return robotsParser(`${baseUrl}/robots.txt`, robotsTxt);
}

/** undefined（无匹配规则）视为允许；仅显式 false 为禁止。 */
export function isUrlAllowed(checker: RobotsChecker | null, url: string): boolean {
  return !checker || checker.isAllowed(url, ROBOTS_UA) !== false;
}
