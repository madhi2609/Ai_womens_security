const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving";

export const PLACE_CATEGORIES = [
  { id: "all", label: "All", filters: [] },
  { id: "police", label: "Police", filters: ['["amenity"="police"]'] },
  {
    id: "health",
    label: "Hospitals & clinics",
    filters: [
      '["amenity"~"hospital|clinic|doctors"]',
      '["healthcare"~"hospital|clinic"]',
    ],
  },
  {
    id: "pharmacy",
    label: "Pharmacies",
    filters: ['["amenity"="pharmacy"]'],
  },
  { id: "bus", label: "Bus stops", filters: ['["highway"="bus_stop"]'] },
  {
    id: "rail",
    label: "Railway",
    filters: ['["railway"~"station|halt"]'],
  },
  { id: "atm", label: "ATMs", filters: ['["amenity"="atm"]'] },
];

const ALL_FILTERS = PLACE_CATEGORIES.slice(1).flatMap((category) => category.filters);

function distanceInMeters(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getElementCoordinates(element) {
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return { latitude: element.lat, longitude: element.lon };
  }
  if (
    Number.isFinite(element.center?.lat) &&
    Number.isFinite(element.center?.lon)
  ) {
    return {
      latitude: element.center.lat,
      longitude: element.center.lon,
    };
  }
  return null;
}

function getAddress(tags) {
  const fields = [
    tags["addr:housenumber"],
    tags["addr:street"],
    tags["addr:suburb"],
    tags["addr:city"],
    tags["addr:postcode"],
  ].filter(Boolean);
  return fields.length ? fields.join(", ") : null;
}

function toPlace(element, origin) {
  const coordinates = getElementCoordinates(element);
  const tags = element.tags || {};
  const name = tags.name || tags["name:en"];
  if (!coordinates || !name) {
    return null;
  }
  return {
    id: `${element.type}-${element.id}`,
    name,
    category:
      tags.amenity ||
      tags.healthcare ||
      tags.highway ||
      tags.railway ||
      "place",
    coordinates,
    distance: Math.round(distanceInMeters(origin, coordinates)),
    address: getAddress(tags),
    phone: tags.phone || tags["contact:phone"] || null,
  };
}

async function requestJson(url, options, provider) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    if (response.status === 429) {
      throw new Error(`${provider} rate limit reached. Wait a moment and retry.`);
    }
    if (!response.ok) {
      throw new Error(`${provider} returned HTTP ${response.status}. Please retry.`);
    }
    try {
      return await response.json();
    } catch {
      throw new Error(`${provider} returned an unreadable response. Please retry.`);
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`${provider} request timed out. Check your connection and retry.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function buildOverpassQuery(filters, latitude, longitude, radius) {
  const searches = filters.map(
    (filter) =>
      `nwr(around:${radius},${latitude},${longitude})${filter};`
  );
  return `[out:json][timeout:20];(${searches.join("")});out center tags;`;
}

async function runOverpass(query) {
  const data = await requestJson(
    OVERPASS_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `data=${encodeURIComponent(query)}`,
    },
    "OpenStreetMap places search"
  );
  if (!Array.isArray(data.elements)) {
    throw new Error("Places provider returned an invalid response. Please retry.");
  }
  return data.elements;
}

export async function searchNearbyPlaces(
  location,
  { radius = 1000, category = "all", query = "" } = {}
) {
  const latitude = location?.coords?.latitude;
  const longitude = location?.coords?.longitude;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error("A current GPS location is required to search nearby.");
  }

  let filters;
  if (query.trim()) {
    const escapedQuery = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filters = [`["name"~"${escapedQuery}",i]`];
  } else {
    const selected = PLACE_CATEGORIES.find((item) => item.id === category);
    filters = selected?.filters.length ? selected.filters : ALL_FILTERS;
  }
  const elements = await runOverpass(
    buildOverpassQuery(filters, latitude, longitude, radius)
  );
  const uniqueElements = new Map();
  for (const element of elements) {
    uniqueElements.set(`${element.type}-${element.id}`, element);
  }
  return [...uniqueElements.values()]
    .map((element) => toPlace(element, { latitude, longitude }))
    .filter(Boolean)
    .sort((left, right) => left.distance - right.distance);
}

export async function getDrivingRoute(origin, destination) {
  const coordinates = [
    origin.longitude,
    origin.latitude,
    destination.longitude,
    destination.latitude,
  ];
  if (!coordinates.every(Number.isFinite)) {
    throw new Error("Valid origin and destination coordinates are required.");
  }
  const url = `${OSRM_URL}/${coordinates.join(",")}?overview=full&geometries=geojson`;
  const data = await requestJson(url, undefined, "OSRM driving directions");
  if (data.code !== "Ok" || !data.routes?.[0]?.geometry?.coordinates?.length) {
    throw new Error("OSRM could not find a driving route for this destination.");
  }
  return {
    distanceMeters: data.routes[0].distance,
    durationSeconds: data.routes[0].duration,
    geometry: data.routes[0].geometry,
  };
}

export function getGoogleDirectionsUrl(origin, destination) {
  const originText = `${origin.latitude},${origin.longitude}`;
  const destinationText = `${destination.latitude},${destination.longitude}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
    originText
  )}&destination=${encodeURIComponent(destinationText)}&travelmode=driving`;
}

export function formatDistance(meters) {
  return meters >= 1000
    ? `${(meters / 1000).toFixed(1)} km`
    : `${Math.round(meters)} m`;
}

export function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) {
    return "less than 1 min";
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours} hr ${remainingMinutes} min` : `${hours} hr`;
}
