import { useMessages } from '../i18n'
import type { VrmLicense } from '../lib/identity/vrmLicense'
import { omitDids } from '../lib/standin/context'
import { Icon } from './Icon'

export function VrmLicenseSummary({ license }: { license: VrmLicense }) {
  const t = useMessages().vrm, c = license.conditions
  function value(token: string | boolean | undefined): string {
    if (token === undefined) return t.unknown
    const key = typeof token === 'boolean' ? token ? 'Allow' : 'Disallow' : token
    const normal = { Everyone: 'everyone', OnlyAuthor: 'onlyAuthor', ExplicitlyLicensedPerson: 'onlySeparatelyLicensedPerson' }[key] ?? key
    return Object.hasOwn(t.values, normal) ? t.values[normal as keyof typeof t.values] : omitDids(key.replaceAll('_', ' '))
  }
  const rows = [
    [t.title, license.title], [t.authors, license.authors.join(', ')], [t.permission, value(c.avatarPermission)],
    [t.redistribution, [value(c.allowRedistribution), c.licenseName && value(c.licenseName)].filter(Boolean).join(' · ')],
    [t.commercial, value(c.commercialUsage)], [t.modification, value(c.modification)], [t.credit, value(c.creditNotation)],
  ]
  const links = [[t.license, license.urls.licenseUrl], [t.extraLicense, license.urls.otherLicenseUrl], [t.permissionLink, license.urls.otherPermissionUrl]]
  return <div class="vrm-license">
    <dl>{rows.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{omitDids(text || t.unknown)}</dd></div>)}</dl>
    {license.credit && <p class="vrm-attribution">{omitDids(license.credit)}</p>}
    <div class="vrm-links">{links.map(([label, url]) => url && <a href={url} key={label} target="_blank" rel="noopener noreferrer">{label}<Icon name="external" /></a>)}</div>
    <details><summary>{t.details}</summary><dl>{[
      [t.violent, value(c.allowExcessivelyViolentUsage)], [t.sexual, value(c.allowExcessivelySexualUsage)],
      [t.political, value(c.allowPoliticalOrReligiousUsage)], [t.hate, value(c.allowAntisocialOrHateUsage)],
    ].map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl></details>
  </div>
}
