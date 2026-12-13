// Shape editing for the layout editor only: corner dragging and drawing.
// Loaded on demand, so buyers never download Geoman.
import L from 'leaflet'
import '@geoman-io/leaflet-geoman-free'
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'

type Corners = (latlngs: L.LatLng[]) => void

// Geoman only equips maps and shapes made after it loads; ours already exist
// (its typings say Layer, but reInitLayer handles a Map too)
const equip = (layer: L.Layer | L.Map) => L.PM.reInitLayer(layer as L.Layer)

export function enableCorners(poly: L.Polygon, onEdit: Corners) {
  equip(poly)
  poly.pm.enable({ allowSelfIntersection: false, snappable: true })
  poly.on('pm:edit', () => onEdit((poly.getLatLngs() as L.LatLng[][])[0]))
}

export function drawShape(map: L.Map, onDone: Corners) {
  equip(map)
  map.pm.setGlobalOptions({
    snappable: true,
    snapDistance: 14,
    allowSelfIntersection: false,
  })
  map.pm.enableDraw('Polygon', { finishOn: null })
  map.once('pm:create', (e) => {
    const layer = e.layer as L.Polygon
    const corners = (layer.getLatLngs() as L.LatLng[][])[0]
    layer.remove()
    map.pm.disableDraw()
    onDone(corners)
  })
}

export function stopDrawing(map: L.Map) {
  map.pm?.disableDraw()
}
