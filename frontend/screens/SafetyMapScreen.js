import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Linking,
} from 'react-native';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { useAuth } from '../context/AuthContext';

const OPENSTREETMAP_HTML = `<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
    <style>
      html, body, #map { width: 100%; height: 100%; margin: 0; padding: 0; }
    </style>
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  </head>
  <body>
    <div id="map"></div>
    <script>
      (function () {
        function send(message) {
          window.ReactNativeWebView.postMessage(message);
        }
        if (!window.L) {
          send('map-error');
          return;
        }

        var map = L.map('map', { zoomControl: true }).setView([12.9716, 77.6412], 15);
        var tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
        }).addTo(map);
        var routeLayer = L.layerGroup().addTo(map);
        var markerLayer = L.layerGroup().addTo(map);
        var failedTiles = 0;
        var loadedTiles = 0;
        var lastLocation = null;
        var lastRouteSignature = null;

        function escapeHtml(value) {
          return String(value).replace(/[&<>"']/g, function (character) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
          });
        }

        tiles.on('tileload', function () {
          loadedTiles += 1;
        });
        tiles.on('tileerror', function () {
          failedTiles += 1;
          if (failedTiles >= 3 && loadedTiles === 0) send('tiles-error');
        });

        window.updateMapState = function (state) {
          var location = state.currentLocation;
          markerLayer.clearLayers();
          routeLayer.clearLayers();

          if (state.locationReady) {
            L.circleMarker([location.latitude, location.longitude], {
              radius: 8, color: '#ffffff', weight: 2, fillColor: '#3b82f6', fillOpacity: 1
            }).addTo(markerLayer).bindPopup('Your location');
          }

          if (state.route) {
            var routeCoordinates = state.route.coordinates || [];
            if (routeCoordinates.length) {
              L.polyline(routeCoordinates.map(function (point) {
                return [point.latitude, point.longitude];
              }), { color: '#22c55e', weight: 5 }).addTo(routeLayer);
            }
            if (state.route.start) {
              L.circleMarker([state.route.start.latitude, state.route.start.longitude], {
                radius: 7, color: '#ffffff', weight: 2, fillColor: '#3b82f6', fillOpacity: 1
              }).addTo(markerLayer).bindPopup(escapeHtml(state.route.startName || 'Route start'));
            }
            if (state.route.end) {
              L.circleMarker([state.route.end.latitude, state.route.end.longitude], {
                radius: 7, color: '#ffffff', weight: 2, fillColor: '#f59e0b', fillOpacity: 1
              }).addTo(markerLayer).bindPopup(escapeHtml(state.destination || 'Destination'));
            }
            state.safePoints.forEach(function (point) {
              L.circleMarker([point.latitude, point.longitude], {
                radius: 6, color: '#ffffff', weight: 2, fillColor: '#22c55e', fillOpacity: 1
              }).addTo(markerLayer).bindPopup(escapeHtml(point.name) + '<br>' + escapeHtml(point.type));
            });

            var signature = routeCoordinates.length + ':' +
              (routeCoordinates[0] ? routeCoordinates[0].latitude + ',' + routeCoordinates[0].longitude : '') + ':' +
              (routeCoordinates[routeCoordinates.length - 1] ? routeCoordinates[routeCoordinates.length - 1].latitude + ',' + routeCoordinates[routeCoordinates.length - 1].longitude : '');
            if (routeCoordinates.length && signature !== lastRouteSignature) {
              map.fitBounds(routeLayer.getBounds(), { padding: [32, 32], maxZoom: 16 });
              lastRouteSignature = signature;
            }
          } else if (state.locationReady && (!lastLocation ||
            lastLocation.latitude !== location.latitude || lastLocation.longitude !== location.longitude)) {
            map.setView([location.latitude, location.longitude], 15);
          }

          if (!state.route) lastRouteSignature = null;
          lastLocation = location;
        };

        send('ready');
      })();
    </script>
  </body>
</html>`;

const toRadians = (degrees) => (degrees * Math.PI) / 180;

const distanceBetweenPoints = (first, second) => {
  const earthRadiusKm = 6371;
  const latitudeDifference = toRadians(second.latitude - first.latitude);
  const longitudeDifference = toRadians(second.longitude - first.longitude);
  const firstLatitude = toRadians(first.latitude);
  const secondLatitude = toRadians(second.latitude);
  const haversine = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(firstLatitude) * Math.cos(secondLatitude) * Math.sin(longitudeDifference / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
};

const getCumulativeRouteDistances = (coordinates) => {
  const distances = [0];
  for (let index = 1; index < coordinates.length; index += 1) {
    distances.push(distances[index - 1] + distanceBetweenPoints(coordinates[index - 1], coordinates[index]));
  }
  return distances;
};

const sampleRouteCoordinates = (coordinates, cumulativeDistances) => {
  const totalDistance = cumulativeDistances[cumulativeDistances.length - 1];
  const sampleCount = Math.max(2, Math.min(101, Math.ceil(totalDistance) + 1));
  const samples = [];
  let segmentIndex = 0;

  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const targetDistance = totalDistance * sampleIndex / (sampleCount - 1);
    while (segmentIndex < cumulativeDistances.length - 2
      && cumulativeDistances[segmentIndex + 1] < targetDistance) {
      segmentIndex += 1;
    }
    const segmentDistance = cumulativeDistances[segmentIndex + 1] - cumulativeDistances[segmentIndex];
    const fraction = segmentDistance === 0
      ? 0
      : (targetDistance - cumulativeDistances[segmentIndex]) / segmentDistance;
    const start = coordinates[segmentIndex];
    const end = coordinates[segmentIndex + 1];
    samples.push({
      latitude: start.latitude + (end.latitude - start.latitude) * fraction,
      longitude: start.longitude + (end.longitude - start.longitude) * fraction,
    });
  }
  return samples;
};

const getPlacePositionOnRoute = (place, coordinates, cumulativeDistances) => {
  let nearestDistanceKm = Infinity;
  let distanceFromStartKm = 0;

  for (let index = 0; index < coordinates.length - 1; index += 1) {
    const start = coordinates[index];
    const end = coordinates[index + 1];
    const middleLatitude = toRadians((start.latitude + end.latitude + place.latitude) / 3);
    const longitudeScale = 111.32 * Math.cos(middleLatitude);
    const latitudeScale = 110.574;
    const segmentX = (end.longitude - start.longitude) * longitudeScale;
    const segmentY = (end.latitude - start.latitude) * latitudeScale;
    const placeX = (place.longitude - start.longitude) * longitudeScale;
    const placeY = (place.latitude - start.latitude) * latitudeScale;
    const segmentLengthSquared = segmentX ** 2 + segmentY ** 2;
    const fraction = segmentLengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, (placeX * segmentX + placeY * segmentY) / segmentLengthSquared));
    const closestPoint = {
      latitude: start.latitude + (end.latitude - start.latitude) * fraction,
      longitude: start.longitude + (end.longitude - start.longitude) * fraction,
    };
    const distanceFromRouteKm = distanceBetweenPoints(place, closestPoint);

    if (distanceFromRouteKm < nearestDistanceKm) {
      nearestDistanceKm = distanceFromRouteKm;
      distanceFromStartKm = cumulativeDistances[index]
        + (cumulativeDistances[index + 1] - cumulativeDistances[index]) * fraction;
    }
  }

  return { distanceFromRouteKm: nearestDistanceKm, distanceFromStartKm };
};

export default function MapScreen() {
  const { user } = useAuth();
  const mapRef = useRef(null);
  const placeSearchRequestRef = useRef(0);
  const [destination, setDestination] = useState('');
  const [origin, setOrigin] = useState('');
  const [selectedOrigin, setSelectedOrigin] = useState(null);
  const [selectedDestination, setSelectedDestination] = useState(null);
  const [originSuggestions, setOriginSuggestions] = useState([]);
  const [destinationSuggestions, setDestinationSuggestions] = useState([]);
  const [activePlaceField, setActivePlaceField] = useState(null);
  const [placeSearchError, setPlaceSearchError] = useState(null);
  const [useCurrentLocation, setUseCurrentLocation] = useState(false);
  const [route, setRoute] = useState(null);
  const [safePoints, setSafePoints] = useState([]);
  const [searching, setSearching] = useState(false);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [placesError, setPlacesError] = useState(null);
  const [currentLocation, setCurrentLocation] = useState({
    latitude: 12.9716,
    longitude: 77.6412,
  });
  const [locationReady, setLocationReady] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(null);
  const [routeActive, setRouteActive] = useState(false);

  useEffect(() => {
    const placeName = activePlaceField === 'origin' ? origin : destination;
    if (!activePlaceField || placeName.trim().length < 3) {
      if (activePlaceField === 'origin') setOriginSuggestions([]);
      if (activePlaceField === 'destination') setDestinationSuggestions([]);
      return undefined;
    }

    const requestId = ++placeSearchRequestRef.current;
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(placeName.trim())}`, {
          headers: { 'Accept': 'application/json', 'User-Agent': 'AIWomenSecurity/1.0' },
        });
        if (!response.ok) throw new Error(`Place search returned ${response.status}.`);
        const results = await response.json();
        if (requestId !== placeSearchRequestRef.current) return;
        if (activePlaceField === 'origin') setOriginSuggestions(results);
        else setDestinationSuggestions(results);
        setPlaceSearchError(null);
      } catch (error) {
        if (requestId !== placeSearchRequestRef.current) return;
        console.warn('Place suggestions could not be loaded', error?.message || error);
        setPlaceSearchError('Place suggestions are unavailable. Check your connection and try again.');
      }
    }, 1000);

    return () => {
      clearTimeout(timeout);
      placeSearchRequestRef.current += 1;
    };
  }, [activePlaceField, origin, destination]);

  useEffect(() => {
    if (!mapReady) return;
    mapRef.current?.injectJavaScript(`window.updateMapState(${JSON.stringify({
      currentLocation,
      locationReady,
      route: routeActive ? route : null,
      safePoints,
      destination: destination.trim(),
    })}); true;`);
  }, [mapReady, currentLocation, locationReady, route, routeActive, safePoints, destination]);


  // SOS location broadcasting state
  const [sosBroadcasting, setSosBroadcasting] = useState(false);
  const [sosSession, setSosSession] = useState(null);
  const locationSubscriptionRef = useRef(null);
  const pollingRef = useRef(null);
  const trackingStartRef = useRef(false);
  const locationPermissionDeniedRef = useRef(false);

  const LOCATION_POLL_INTERVAL = 5000;
  const CURRENT_SOS_SESSION_KEY = `currentSOSSession:${user?.id}`;

  // Get current GPS location on mount
  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          const loc = await Location.getCurrentPositionAsync({});
          const coords = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
          };
          setCurrentLocation(coords);
          setLocationReady(true);
        }
      } catch (e) {
        console.warn('Could not acquire the current GPS location:', e?.message || e);
      }
    })();

    setSosSession(null);
    setSosBroadcasting(false);
    if (user?.id) pollForSosSession();

    return () => {
      stopSosPolling();
      stopLocationTracking();
    };
  }, [user?.id]);

  const pollForSosSession = () => {
    checkCurrentSosSession();
    pollingRef.current = setInterval(checkCurrentSosSession, LOCATION_POLL_INTERVAL);
  };

  const stopSosPolling = () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  };

  const checkCurrentSosSession = async () => {
    try {
      const raw = await AsyncStorage.getItem(CURRENT_SOS_SESSION_KEY);
      if (!raw) {
        if (locationSubscriptionRef.current || trackingStartRef.current) {
          stopLocationTracking();
        }
        return;
      }
      const session = JSON.parse(raw);
      if (session && session.active && !session.rescueCompleted) {
        if (!locationSubscriptionRef.current && !trackingStartRef.current && !locationPermissionDeniedRef.current) {
          void startLocationTracking(session);
        }
      } else if (session && (!session.active || session.rescueCompleted)) {
        if (locationSubscriptionRef.current || trackingStartRef.current) stopLocationTracking();
      }
    } catch (e) {
      console.warn('Failed to check SOS session', e?.message || e);
    }
  };

  const startLocationTracking = async (session) => {
    if (trackingStartRef.current || locationSubscriptionRef.current) return;
    trackingStartRef.current = true;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        locationPermissionDeniedRef.current = true;
        Alert.alert('Location Permission', 'Permission to access location was denied. Local SOS location tracking is unavailable.');
        return;
      }
      if (!trackingStartRef.current) return;

      const subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 5000, distanceInterval: 5 },
        (loc) => {
          const coords = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
          setCurrentLocation(coords);
          setLocationReady(true);
          persistActiveSosLocation(coords, session).catch((err) => console.warn('Could not save active SOS location locally', err));
        }
      );
      if (!trackingStartRef.current) {
        subscription.remove();
        return;
      }
      locationSubscriptionRef.current = subscription;
      setSosSession(session);
      setSosBroadcasting(true);
    } catch (e) {
      console.warn('Local SOS location watch failed:', e?.message || e);
    } finally {
      trackingStartRef.current = false;
    }
  };

  const stopLocationTracking = async () => {
    trackingStartRef.current = false;
    setSosBroadcasting(false);
    setSosSession(null);
    const subscription = locationSubscriptionRef.current;
    locationSubscriptionRef.current = null;
    if (subscription && typeof subscription.remove === 'function') {
      try {
        subscription.remove();
      } catch (error) {
        console.warn('Could not stop the local SOS location watch:', error?.message || error);
      }
    }
  };

  const persistActiveSosLocation = async (coords, session) => {
    try {
      await AsyncStorage.setItem('sos_live_location', JSON.stringify({ sessionId: session?.id, coords, timestamp: Date.now() }));
    } catch (e) {
      console.warn('Could not persist local SOS location:', e?.message || e);
    }
  };

  const markRescueCompleted = async () => {
    try {
      const raw = await AsyncStorage.getItem(CURRENT_SOS_SESSION_KEY);
      if (!raw) return;
      const session = JSON.parse(raw);
      session.rescueCompleted = true;
      session.active = false;
      await AsyncStorage.setItem(CURRENT_SOS_SESSION_KEY, JSON.stringify(session));
      stopLocationTracking();
      Alert.alert('Local tracking stopped', 'Location updates were stopped on this device. The recorded alert remains on SafeSteps; no live updates were sent.');
    } catch (e) {
      console.warn('Failed to mark rescue completed', e?.message || e);
    }
  };

  const handleSearchDestination = () => {
    if (!destination.trim()) return Alert.alert('Missing destination', 'Enter a destination place to plan your route.');
    if (!selectedDestination || selectedDestination.name !== destination) {
      return Alert.alert('Choose a destination', 'Type the destination and select the correct place from the suggestions.');
    }
    if (!useCurrentLocation && (!selectedOrigin || selectedOrigin.name !== origin)) {
      return Alert.alert('Choose a starting place', 'Type the starting place and select the correct place from the suggestions, or choose GPS.');
    }
    setActivePlaceField(null);
    findRoute().catch((error) => Alert.alert('Route unavailable', error.message || 'Could not find this route. Check your connection and try again.'));
  };

  const findRoute = async () => {
    setSearching(true);
    setRouteActive(false);
    setRoute(null);
    setSafePoints([]);
    setPlacesError(null);
    try {
      let start;
      let startName;
      if (useCurrentLocation) {
        if (!locationReady) {
          throw new Error('Current GPS location is unavailable. Enter a starting place, or enable location access and retry.');
        }
        start = currentLocation;
        startName = 'Your location';
      } else {
        start = { latitude: selectedOrigin.latitude, longitude: selectedOrigin.longitude };
        startName = selectedOrigin.name;
      }
      if (!start) {
        throw new Error('Current GPS location is unavailable. Enter a starting place, or enable location access and retry.');
      }
      const end = { latitude: selectedDestination.latitude, longitude: selectedDestination.longitude };
      const directionsUrl = `https://router.project-osrm.org/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson`;
      const routeResponse = await fetch(directionsUrl);
      if (!routeResponse.ok) throw new Error('The routing service is unavailable.');
      const routeData = await routeResponse.json();
      if (!routeData.routes?.length) throw new Error('No driving route was found between these places.');
      const roadRoute = routeData.routes[0];
      const coordinates = roadRoute.geometry.coordinates.map(([longitude, latitude]) => ({ latitude, longitude }));
      if (coordinates.length < 2) throw new Error('The routing service returned an incomplete route. Please try different place results.');
      const km = roadRoute.distance / 1000;
      const routeResult = {
        coordinates,
        distanceKm: km,
        durationMinutes: Math.round(roadRoute.duration / 60),
        start,
        end,
        startName,
        destinationName: selectedDestination.name,
      };
      setRoute(routeResult);
      setRouteActive(true);
      setPlacesLoading(true);
      try {
        const nearby = await fetchNearbySafetyPlaces(coordinates);
        setSafePoints(nearby);
      } catch (placesError) {
        console.warn('Could not load public places along route', placesError?.message || placesError);
        setPlacesError('The route is ready, but public places could not be loaded. Check your connection and try again.');
      } finally {
        setPlacesLoading(false);
      }
    } finally {
      setSearching(false);
    }
  };

  const fetchNearbySafetyPlaces = async (coordinates) => {
    const cumulativeDistances = getCumulativeRouteDistances(coordinates);
    const routeSamples = sampleRouteCoordinates(coordinates, cumulativeDistances);
    const aroundCoordinates = routeSamples.map((point) => `${point.latitude},${point.longitude}`).join(',');
    const facilityRadiusMeters = 1200;
    const query = `[out:json][timeout:30];(nwr(around:${facilityRadiusMeters},${aroundCoordinates})[amenity~"^(police|hospital|clinic|doctors|fire_station|school|kindergarten|college|university)$"];nwr(around:${facilityRadiusMeters},${aroundCoordinates})[healthcare~"^(hospital|clinic|doctor|health_post)$"];nwr(around:${facilityRadiusMeters},${aroundCoordinates})[social_facility~"^(shelter|women_shelter)$"];);out center tags;`;
    const response = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
        'User-Agent': 'AIWomenSecurity/1.0',
      },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!response.ok) throw new Error(`Places service returned ${response.status}.`);
    const data = await response.json();
    const types = {
      police: 'Police station',
      hospital: 'Hospital',
      clinic: 'Clinic',
      doctors: 'Medical service',
      fire_station: 'Fire station',
      school: 'School',
      kindergarten: 'Kindergarten',
      college: 'College',
      university: 'University',
    };
    const healthcareTypes = {
      hospital: 'Hospital',
      clinic: 'Clinic',
      doctor: 'Medical service',
      doctors: 'Medical service',
      health_post: 'Health post',
    };
    const seenFacilities = new Set();
    return (data.elements || []).filter((item) => {
      const id = `${item.type}-${item.id}`;
      if (seenFacilities.has(id)) return false;
      seenFacilities.add(id);
      return true;
    }).map((item) => {
      const latitude = item.lat ?? item.center?.lat;
      const longitude = item.lon ?? item.center?.lon;
      const tags = item.tags || {};
      const type = tags.social_facility === 'women_shelter'
        ? "Women's shelter"
        : tags.social_facility
          ? 'Community shelter'
          : types[tags.amenity] || healthcareTypes[tags.healthcare] || 'Clinic';
      return {
        id: `${item.type}-${item.id}`,
        name: tags.name || type,
        type,
        latitude,
        longitude,
        phone: tags.phone || tags['contact:phone'],
      };
    }).filter((place) => Number.isFinite(place.latitude) && Number.isFinite(place.longitude))
      .map((place) => ({
        ...place,
        ...getPlacePositionOnRoute(place, coordinates, cumulativeDistances),
      }))
      .filter((place) => place.distanceFromRouteKm <= facilityRadiusMeters / 1000)
      .sort((first, second) => first.distanceFromStartKm - second.distanceFromStartKm)
      .slice(0, 50);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Safety Mapping</Text>
        <Text style={styles.subtitle}>Choose a start and destination to see the driving route and public places along it</Text>
      </View>

      {/* Active SOS location is stored locally only; no live backend endpoint exists. */}
      {sosBroadcasting && (
        <View style={styles.broadcastCard}>
          <Text style={styles.broadcastTitle}>SOS location tracking active on this device</Text>
          <Text style={styles.broadcastText}>Session: {sosSession?.id || 'â€”'}</Text>
          <Text style={styles.broadcastText}>This location is not sent to SafeSteps or your contacts.</Text>
          <Text style={styles.broadcastCoords}>
            {locationReady
              ? `Current: ${currentLocation.latitude.toFixed(5)}, ${currentLocation.longitude.toFixed(5)}`
              : 'Waiting for the current GPS fix…'}
          </Text>
          <View style={{ height: 8 }} />
          <TouchableOpacity style={styles.rescueButton} onPress={markRescueCompleted}>
            <Text style={styles.rescueButtonText}>Stop local location tracking</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Current Location Status */}
      <View style={styles.locationCard}>
        <Text style={styles.locationTitle}>ðŸ“ Current Location</Text>
        {locationReady ? (
          <>
            <View style={styles.coordinateRow}>
              <Text style={styles.coordinateLabel}>Latitude:</Text>
              <Text style={styles.coordinateValue}>{currentLocation.latitude.toFixed(4)}</Text>
            </View>
            <View style={styles.coordinateRow}>
              <Text style={styles.coordinateLabel}>Longitude:</Text>
              <Text style={styles.coordinateValue}>{currentLocation.longitude.toFixed(4)}</Text>
            </View>
            <Text style={styles.locationStatus}>GPS location acquired</Text>
          </>
        ) : (
          <Text style={[styles.locationStatus, styles.locationUnavailable]}>GPS unavailable · enter a starting place to plan your route</Text>
        )}
      </View>

      {/* Destination Search */}
      <View style={styles.searchSection}>
        <Text style={styles.sectionLabel}>Plan your trip</Text>
        <View style={styles.searchContainer}>
          <TextInput
            style={styles.searchInput}
            placeholder={useCurrentLocation ? 'Using current location' : 'From place (e.g., Rajaghatta)'}
            placeholderTextColor="#999"
            value={origin}
            editable={!useCurrentLocation}
            onFocus={() => setActivePlaceField('origin')}
            onChangeText={(value) => {
              setOrigin(value);
              setSelectedOrigin(null);
              setOriginSuggestions([]);
              setPlaceSearchError(null);
              setUseCurrentLocation(false);
              setActivePlaceField('origin');
            }}
            onSubmitEditing={handleSearchDestination}
            returnKeyType="next"
          />
          <TouchableOpacity
            style={styles.searchButton}
            onPress={() => {
              setUseCurrentLocation((value) => !value);
              setOrigin('');
              setSelectedOrigin(null);
              setOriginSuggestions([]);
              setActivePlaceField(null);
            }}
          >
            <Text style={styles.searchButtonText}>{useCurrentLocation ? 'Place' : 'GPS'}</Text>
          </TouchableOpacity>
        </View>
        {activePlaceField === 'origin' && originSuggestions.map((place) => (
          <TouchableOpacity
            key={place.place_id}
            style={styles.placeSuggestion}
            onPress={() => {
              setOrigin(place.display_name);
              setSelectedOrigin({ name: place.display_name, latitude: Number(place.lat), longitude: Number(place.lon) });
              setOriginSuggestions([]);
              setActivePlaceField(null);
              setPlaceSearchError(null);
            }}
          >
            <Text style={styles.placeSuggestionText} numberOfLines={2}>{place.display_name}</Text>
          </TouchableOpacity>
        ))}
        {activePlaceField === 'origin' && placeSearchError && <Text style={styles.placesStatus}>{placeSearchError}</Text>}
        <View style={styles.searchContainer}>
          <TextInput
            style={styles.searchInput}
            placeholder="To destination (e.g., Doddaballapura)"
            placeholderTextColor="#999"
            value={destination}
            onFocus={() => setActivePlaceField('destination')}
            onChangeText={(value) => {
              setDestination(value);
              setSelectedDestination(null);
              setDestinationSuggestions([]);
              setPlaceSearchError(null);
              setActivePlaceField('destination');
            }}
            onSubmitEditing={handleSearchDestination}
            returnKeyType="search"
          />
          <TouchableOpacity
            style={[styles.searchButton, styles.routeSearchButton]}
            onPress={handleSearchDestination}
            disabled={searching}
          >
            <Text style={styles.searchButtonText}>{searching ? 'Routing…' : 'Search'}</Text>
          </TouchableOpacity>
        </View>
        {activePlaceField === 'destination' && destinationSuggestions.map((place) => (
          <TouchableOpacity
            key={place.place_id}
            style={styles.placeSuggestion}
            onPress={() => {
              setDestination(place.display_name);
              setSelectedDestination({ name: place.display_name, latitude: Number(place.lat), longitude: Number(place.lon) });
              setDestinationSuggestions([]);
              setActivePlaceField(null);
              setPlaceSearchError(null);
            }}
          >
            <Text style={styles.placeSuggestionText} numberOfLines={2}>{place.display_name}</Text>
          </TouchableOpacity>
        ))}
        {activePlaceField === 'destination' && placeSearchError && <Text style={styles.placesStatus}>{placeSearchError}</Text>}
      </View>

      {/* OpenStreetMap tiles are loaded without a Google Maps API key. */}
      <View style={styles.mapContainer}>
        <WebView
          ref={mapRef}
          source={{ html: OPENSTREETMAP_HTML }}
          userAgent="AIWomenSecurity/1.0"
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          onMessage={(event) => {
            if (event.nativeEvent.data === 'ready') {
              setMapError(null);
              setMapReady(true);
            } else if (event.nativeEvent.data === 'tiles-error' || event.nativeEvent.data === 'map-error') {
              setMapError('OpenStreetMap could not load. Check your internet connection and try again.');
            }
          }}
          onError={(event) => {
            console.warn('OpenStreetMap view failed', event.nativeEvent.description);
            setMapError('The map could not be opened. Check your internet connection and try again.');
          }}
          style={StyleSheet.absoluteFillObject}
        />
        {mapError && <View style={styles.mapError}><Text style={styles.mapErrorText}>{mapError}</Text></View>}
      </View>
      {/* Safe Points Along Route */}
      {routeActive && (
        <View style={styles.safePointsSection}>
          <Text style={styles.sectionLabel}>Route summary</Text>
          <Text style={styles.safePointDistance}>{route?.startName} to {route?.destinationName} · {route?.distanceKm.toFixed(1)} km driving · about {route?.durationMinutes} min</Text>
          <Text style={[styles.sectionLabel, { marginTop: 14 }]}>Public places along this route</Text>
          <Text style={styles.placesNote}>OpenStreetMap listings within 1.2 km of the route. Distances below are measured from the starting place; mapped data may be incomplete.</Text>
          {placesLoading ? (
            <Text style={styles.placesStatus}>Finding schools, hospitals, police stations and other services along the route…</Text>
          ) : placesError ? (
            <Text style={styles.placesStatus}>{placesError}</Text>
          ) : safePoints.length === 0 ? (
            <Text style={styles.placesStatus}>No public places were found along this route in OpenStreetMap.</Text>
          ) : (
            <View style={styles.safePointsList}>
              {safePoints.map((point) => (
                <View key={point.id} style={styles.safePointCard}>
                  <View style={styles.safePointDot} />
                  <View style={styles.safePointInfo}>
                    <Text style={styles.safePointName}>{point.name}</Text>
                    <Text style={styles.safePointDistance}>{point.type} · {point.distanceFromStartKm.toFixed(1)} km from start · {point.distanceFromRouteKm.toFixed(1)} km off route</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.navigateButton}
                    onPress={() => point.phone ? Linking.openURL(`tel:${point.phone}`) : Linking.openURL(`https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=17/${point.latitude}/${point.longitude}`)}
                  >
                    <Text style={styles.navigateButtonText}>{point.phone ? 'Call' : 'Map'}</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 40,
  },
  header: {
    marginBottom: 20,
    marginTop: 10,
  },
  title: {
    fontSize: 26,
    fontWeight: 'bold',
    color: '#ffffff',
  },
  subtitle: {
    fontSize: 14,
    color: '#94a3b8',
    marginTop: 4,
  },
  safetyCard: {
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  safetySafe: {
    backgroundColor: 'rgba(76, 175, 80, 0.15)',
    borderColor: '#4caf50',
    borderWidth: 1,
  },
  safetyCaution: {
    backgroundColor: 'rgba(255, 179, 0, 0.15)',
    borderColor: '#ffb300',
    borderWidth: 1,
  },
  safetyHigh: {
    backgroundColor: 'rgba(244, 67, 54, 0.15)',
    borderColor: '#f44336',
    borderWidth: 1,
  },
  safetyTitle: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: 'bold',
    textTransform: 'uppercase',
  },
  safetyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: 8,
  },
  safetyScore: {
    fontSize: 36,
    fontWeight: 'bold',
    color: '#ffffff',
  },
  safetyBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  safetyBadgeText: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 12,
  },
  safetyMeta: {
    color: '#94a3b8',
    fontSize: 12,
  },
  broadcastCard: {
    backgroundColor: 'rgba(220, 38, 38, 0.2)',
    borderColor: '#dc2626',
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  broadcastTitle: {
    color: '#ef4444',
    fontWeight: 'bold',
    fontSize: 15,
    marginBottom: 6,
  },
  broadcastText: {
    color: '#f87171',
    fontSize: 13,
    marginBottom: 2,
  },
  broadcastCoords: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 13,
    marginTop: 4,
  },
  rescueButton: {
    backgroundColor: '#dc2626',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  rescueButtonText: {
    color: '#ffffff',
    fontWeight: 'bold',
  },
  locationCard: {
    backgroundColor: '#1e293b',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#334155',
  },
  locationTitle: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 15,
    marginBottom: 10,
  },
  coordinateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  coordinateLabel: {
    color: '#94a3b8',
  },
  coordinateValue: {
    color: '#ffffff',
    fontWeight: '600',
  },
  locationStatus: {
    color: '#22c55e',
    fontSize: 12,
    marginTop: 8,
  },
  locationUnavailable: {
    color: '#fbbf24',
  },
  searchSection: {
    marginBottom: 16,
  },
  sectionLabel: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 14,
    marginBottom: 8,
  },
  searchContainer: {
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#334155',
    overflow: 'hidden',
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    padding: 12,
    color: '#ffffff',
  },
  searchButton: {
    padding: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchButtonText: {
    fontSize: 14,
    color: '#ffffff',
    fontWeight: '700',
  },
  placeSuggestion: {
    backgroundColor: '#1e293b',
    borderColor: '#334155',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  placeSuggestionText: {
    color: '#e2e8f0',
    fontSize: 13,
  },
  routeSearchButton: {
    paddingHorizontal: 16,
    backgroundColor: '#2563eb',
  },
  placesNote: {
    color: '#94a3b8',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 10,
  },
  placesStatus: {
    color: '#cbd5e1',
    fontSize: 13,
    lineHeight: 19,
    paddingVertical: 10,
  },
  modeSection: {
    marginBottom: 16,
  },
  modeButtonsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  modeButton: {
    flex: 0.48,
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#334155',
  },
  modeButtonActive: {
    borderColor: '#3b82f6',
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
  },
  modeButtonLabel: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 14,
    marginBottom: 4,
  },
  modeButtonDesc: {
    color: '#94a3b8',
    fontSize: 11,
  },
  mapContainer: {
    height: 300,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 16,
    overflow: 'hidden',
  },
  mapError: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
  },
  mapErrorText: { color: '#fca5a5', textAlign: 'center', fontSize: 14 },
  safePointsSection: {
    marginBottom: 16,
  },
  safePointsList: {
    backgroundColor: '#1e293b',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#334155',
  },
  safePointCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  safePointDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#22c55e',
    marginRight: 12,
  },
  safePointInfo: {
    flex: 1,
  },
  safePointName: {
    color: '#ffffff',
    fontWeight: '600',
  },
  safePointDistance: {
    color: '#94a3b8',
    fontSize: 12,
  },
  navigateButton: {
    backgroundColor: '#3b82f6',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  navigateButtonText: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 12,
  },
  emergencySection: {
    marginTop: 8,
  },
  computeButton: {
    backgroundColor: '#2563eb',
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 12,
  },
  computeButtonText: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 14,
  },
  dispatchCard: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#3b82f6',
  },
  dispatchTitle: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 15,
    marginBottom: 6,
  },
  dispatchDetail: {
    color: '#94a3b8',
    fontSize: 13,
    marginBottom: 2,
  },
});
