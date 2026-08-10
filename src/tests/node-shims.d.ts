/**
 * Testlerde kullanılan minimum Node API tip bildirimi.
 * @types/node bu projede bağımlılık değildir ve yeni paket KURULMAMIŞTIR;
 * yalnızca kullanılan tek fonksiyon burada bildirilir.
 */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function existsSync(path: string): boolean;
}
