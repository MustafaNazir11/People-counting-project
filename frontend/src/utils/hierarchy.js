// Country > Store > User helpers shared by the Platform Admin console and the org admin Team page.
// Stores carry an ISO 3166-1 alpha-2 country_code; names come from Intl, so they follow the UI language.

// Region codes Intl names that are not countries.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ'])
const namers = {}

export function countryName(code, locale = 'en') {
  if (!code) return ''
  try {
    namers[locale] ??= new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' })
    return namers[locale].of(code) ?? code
  } catch {
    return code
  }
}

const optionsCache = {}
// Every assigned country code, by name; Intl has no list of regions, so probe AA..ZZ once per locale.
export function countryOptions(locale = 'en') {
  if (optionsCache[locale]) return optionsCache[locale]
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const options = []
  for (const a of letters) {
    for (const b of letters) {
      const code = a + b
      const name = NOT_COUNTRIES.has(code) ? null : countryName(code, locale)
      if (name && name !== code) options.push({ code, name })
    }
  }
  return (optionsCache[locale] = options.sort((x, y) => x.name.localeCompare(y.name, locale)))
}

const byName = (locale) => (a, b) => a.name.localeCompare(b.name, locale)

// [{ code, name, stores }] with countries and their stores sorted by name.
export function groupByCountry(stores, locale = 'en') {
  const groups = new Map()
  for (const store of stores) {
    const code = store.country_code
    if (!groups.has(code)) groups.set(code, { code, name: countryName(code, locale), stores: [] })
    groups.get(code).stores.push(store)
  }
  const result = [...groups.values()].sort(byName(locale))
  result.forEach((g) => g.stores.sort(byName(locale)))
  return result
}

// Users matching every given filter. country/storeId/storeIds (a Set, e.g. one location's stores) match users assigned to such a store, so org
// admins (implicit access to all stores, no assignments) appear only when none is set.
export function filterUsers(users, { query = '', country = null, storeId = null, storeIds = null, status = 'all', multiOnly = false } = {}, storesById = new Map()) {
  const q = query.trim().toLowerCase()
  return users.filter((u) => {
    if (status === 'active' && !u.is_active) return false
    if (status === 'inactive' && u.is_active) return false
    if (multiOnly && u.store_ids.length < 2) return false
    if (storeId != null && !u.store_ids.includes(storeId)) return false
    if (storeIds && !u.store_ids.some((id) => storeIds.has(id))) return false
    if (country && !u.store_ids.some((id) => storesById.get(id)?.country_code === country)) return false
    return !q || [u.name, u.email, u.designation].some((f) => f?.toLowerCase().includes(q))
  })
}

// storeId -> number of users assigned to it.
export function userCountsByStore(users) {
  const counts = new Map()
  for (const u of users) for (const id of u.store_ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  return counts
}
