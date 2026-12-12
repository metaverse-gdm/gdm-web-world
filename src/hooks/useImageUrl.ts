import { useEffect, useMemo, useState } from 'preact/hooks'
import { onImageStored } from '../lib/imageBlobs'

/** Own the object URL until its CID changes or the consumer unmounts. */
export function useImageUrl(cid: string | undefined, load: (cid: string) => Promise<string>) {
  const request = useMemo(() => ({ cid, load }), [cid, load])
  const [image, setImage] = useState<{ request: typeof request; url: string }>()
  useEffect(() => {
    const { cid, load } = request
    if (!cid) return
    let active = true
    let url: string | undefined
    const fetchImage = () => void load(cid).then(next => {
      if (!active || url) { URL.revokeObjectURL(next); return }
      url = next
      setImage({ request, url })
    }).catch(() => { /* Unavailable blobs retain the fallback icon. */ })
    fetchImage()
    const off = onImageStored(cid, () => { if (!url) fetchImage() })
    return () => {
      active = false
      off()
      if (url) URL.revokeObjectURL(url)
    }
  }, [request])
  return image?.request === request ? image.url : undefined
}
