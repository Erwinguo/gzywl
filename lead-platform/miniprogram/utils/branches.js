function distance(a, b) {
 var radians = Math.PI / 180, deltaLat = (b.latitude - a.latitude) * radians, deltaLng = (b.longitude - a.longitude) * radians;
 var h = Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(deltaLng / 2) * Math.sin(deltaLng / 2);
 return 6371000 * 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
}
function distanceText(meters) {
 if (meters < 1000) return Math.max(1, Math.round(meters)) + ' 米';
 return (meters / 1000).toFixed(meters < 100000 ? 1 : 0) + ' 公里';
}
function rank(items, position) {
 return items.map(function (item) {
  var copy = Object.assign({}, item);
  if (position && typeof item.latitude === 'number' && typeof item.longitude === 'number') { copy.distance = distance(position, item); copy.distanceText = distanceText(copy.distance); }
  else { copy.distance = null; copy.distanceText = ''; }
  return copy;
 }).sort(function (a, b) { return position ? (a.distance === null ? Infinity : a.distance) - (b.distance === null ? Infinity : b.distance) || a.id.localeCompare(b.id) : 0; });
}
module.exports = { distance: distance, distanceText: distanceText, rank: rank };
