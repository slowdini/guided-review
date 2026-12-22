/** `1 file`, `3 files`. */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** The last part of a path. */
export function basename(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path
}

/** A path's name and its folder with a trailing slash, `''` at the top. */
export function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf('/')

  return { name: path.slice(cut + 1), dir: path.slice(0, cut + 1) }
}
