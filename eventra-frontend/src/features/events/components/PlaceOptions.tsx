import { countryName } from '@/lib/format'
import type { EventLocation } from '../types'

// The <option>s of a place picker: cities under their country, countries by
// name. "PK" is a whole country, "PK:Lahore" one city in it (see readPlace).
export function PlaceOptions({ locations }: { locations: EventLocation[] }) {
  const citiesByCountry = new Map<string, string[]>()
  for (const place of locations)
    citiesByCountry.set(place.country, [
      ...(citiesByCountry.get(place.country) ?? []),
      place.city,
    ])
  const countries = [...citiesByCountry].sort((a, b) =>
    countryName(a[0]).localeCompare(countryName(b[0])),
  )

  return (
    <>
      <option value="">Anywhere</option>
      {countries.map(([code, cities]) => (
        <optgroup key={code} label={countryName(code)}>
          <option value={code}>All of {countryName(code)}</option>
          {cities.map((city) => (
            <option key={city} value={`${code}:${city}`}>
              {city}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}
