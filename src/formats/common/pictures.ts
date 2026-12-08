const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' }

/** Shows pictures from inside the file as blob: addresses, each unpacked once. An svg shown this way runs nothing. */
export function pictures(read: (path: string) => Promise<Uint8Array>): (img: HTMLImageElement, path: string) => void {
  const urls = new Map<string, Promise<string>>()
  return (img, path) => {
    let url = urls.get(path)
    if (!url) {
      const type = MIME[path.split('.').pop()!.toLowerCase()] ?? ''
      url = read(path).then((data) => URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type })))
      urls.set(path, url)
    }
    img.loading = 'lazy'
    url.then((u) => void (img.src = u), () => img.remove())
  }
}
