import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { BGM_VOLUME, createAudioTrack } from '../lib/bgm'
import type { BgmTrack } from '../lib/bgm'
import { isHttpUrl } from '../lib/wires'
import { Icon } from './Icon'

/** Explicit playback only; never fetch an audio URL while editing or previewing. */
export function BgmPreview({ url, active = true }: { url?: string; active?: boolean }) {
  const t = useMessages()
  const track = useRef<BgmTrack>()
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    setPlaying(false)
    setFailed(false)
    return () => { track.current?.dispose(); track.current = undefined }
  }, [active, url])
  const label = playing ? t.bgmStopPreview : t.bgmPlayPreview
  return <>
    <button type="button" class="icon-button" aria-label={t.bgmPlayPreview} aria-pressed={playing} data-tooltip={label} disabled={!active || !isHttpUrl(url)}
      onClick={() => {
        if (track.current) {
          track.current.dispose()
          track.current = undefined
          setPlaying(false)
          return
        }
        if (!isHttpUrl(url)) return
        setFailed(false)
        let next: BgmTrack
        try { next = createAudioTrack(url) }
        catch { setFailed(true); return }
        track.current = next
        setPlaying(true)
        void next.play().then(() => {
          if (track.current === next) next.fadeTo(BGM_VOLUME, 300)
        }).catch(() => {
          if (track.current !== next) return
          next.dispose()
          track.current = undefined
          setPlaying(false)
          setFailed(true)
        })
      }}><Icon name={playing ? 'pause' : 'play'} /></button>
    {failed && <small class="error" role="alert">{t.bgmPreviewFailed}</small>}
  </>
}
