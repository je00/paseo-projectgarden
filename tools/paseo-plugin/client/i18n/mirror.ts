/**
 * 中文词典跟英文同键：每个键都要有，不许多（对象字面量多写的键类型检查就报）。
 * 复数键英文写 `_one`、`_other`，中文两条都写、写成一样：钉中文时中文放在英文的位上，按英文规则找 `_one`。
 */
export type Mirror<T> = { readonly [K in keyof T]: T[K] extends string ? string : Mirror<T[K]> };
