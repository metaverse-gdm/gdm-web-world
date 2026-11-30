import { useEffect, useMemo, useState } from 'preact/hooks'

/** Own the object URL until its CID changes or the consumer unmounts. */
export function useImageUrl(cid: string | undefined, load: (cid: string) => Promise<string>) {
  const request = useMemo(() => ({ cid, load }), [cid, load])
  const [image, setImage] = useState<{ request: typeof request; url: string }>()
  useEffect(() => {
    const { cid, load } = request
    if (!cid) return
    let active = true
    let url: string | undefined
    void load(cid).then(next => {
      if (!active) { URL.revokeObjectURL(next); return }
      url = next
      setImage({ request, url })
    }).catch(() => { /* Unavailable blobs retain the fallback icon. */ })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [request])
  return image?.request === request ? image.url : undefined
}
