
import React, {
  useState,
  useEffect,
  useContext,
  useRef,
} from "react";

import { useNavigate } from "react-router-dom";

import {
  LoadScript,
  GoogleMap,
  Marker,
} from "@react-google-maps/api";

import { SocketContext } from "../contexts/SocketContext";
import { CaptainDataContext } from "../contexts/CaptainContext";
import "./LiveTrackForCaptain.css";

const mapContainerStyle = {
  width: "100%",
  height: "600px",
};

// Calculate distance between two coordinates in metres
const calculateDistance = (point1, point2) => {
  const R = 6371000;

  const toRad = (value) => (value * Math.PI) / 180;

  const dLat = toRad(point2.lat - point1.lat);
  const dLng = toRad(point2.lng - point1.lng);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(point1.lat)) *
      Math.cos(toRad(point2.lat)) *
      Math.sin(dLng / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const LiveTrackForCaptain = () => {
  const { socket } = useContext(SocketContext);

  const { currentOrder, captain } = useContext(CaptainDataContext);

  const navigate = useNavigate();

  const [captainLocation, setCaptainLocation] = useState(null);
  const [userPosition, setUserPosition] = useState(null);
  const [icons, setIcons] = useState(null);
  const [mapInstance, setMapInstance] = useState(null);

  // Store currently displayed route polylines
  const polylineRefs = useRef([]);

  // Store coordinates used for the previous route request
  const lastRouteOriginRef = useRef(null);
  const lastDestinationRef = useRef(null);

  // Get customer coordinates
  useEffect(() => {
    if (!currentOrder?.shippingAddress) return;

    const fetchCoordinates = async () => {
      try {
        const res = await fetch(
          `${import.meta.env.VITE_BASE_URL}/maps/get-coordinates?address=${encodeURIComponent(
            currentOrder.shippingAddress
          )}`,
          {
            headers: {
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
          }
        );

        if (!res.ok) {
          throw new Error("Failed to fetch customer coordinates");
        }

        const data = await res.json();

        const lat = Number(data.lat);
        const lng = Number(data.lng);

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          throw new Error("Invalid customer coordinates");
        }

        setUserPosition({ lat, lng });
      } catch (err) {
        console.error("Customer location error:", err);
      }
    };

    fetchCoordinates();
  }, [currentOrder]);

  // Get captain live location
  useEffect(() => {
    const userId = currentOrder?.user?._id || currentOrder?.user;
    if (!socket || !captain?._id || !userId) return;

    const registerCaptainSocket = () => {
      socket.emit("join", {
        userId: captain._id,
        userType: "captain",
      });
    };

    registerCaptainSocket();
    socket.on("connect", registerCaptainSocket);

    const updatePosition = () => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const locationData = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };

          setCaptainLocation(locationData);

          socket.emit("location_update_from_captain_for_server", {
            userId,
            locationData: locationData,
          });
        },
        (err) => {
          console.error("Geolocation error:", err);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 5000,
          timeout: 10000,
        }
      );
    };

    updatePosition();

    const interval = setInterval(updatePosition, 10000);

    return () => {
      clearInterval(interval);
      socket.off("connect", registerCaptainSocket);
    };
  }, [socket, currentOrder, captain?._id]);

  // Calculate and display route using the NEW Routes Library
  useEffect(() => {
    if (!window.google || !mapInstance) return;
    if (!captainLocation || !userPosition) return;

    // Avoid recalculating the route for tiny GPS movements.
    const previousOrigin = lastRouteOriginRef.current;
    const previousDestination = lastDestinationRef.current;

    const captainMoved =
      !previousOrigin ||
      calculateDistance(previousOrigin, captainLocation) >= 50;

    const destinationChanged =
      !previousDestination ||
      calculateDistance(previousDestination, userPosition) >= 5;

    if (!captainMoved && !destinationChanged) return;

    let cancelled = false;

    const calculateRoute = async () => {
      try {
        // Load the new Routes Library
        const { Route } =
          await window.google.maps.importLibrary("routes");

        if (cancelled) return;

        // Request the driving route
        const { routes } = await Route.computeRoutes({
          origin: captainLocation,
          destination: userPosition,
          travelMode: "DRIVING",
          fields: ["path"],
        });

        if (cancelled) return;

        if (!routes || routes.length === 0) {
          console.warn("No driving route found.");
          return;
        }

        // Create route polylines
        const newPolylines = routes[0].createPolylines();

        newPolylines.forEach((polyline) => {
          polyline.setOptions({
            strokeColor: "#2E7D32",
            strokeWeight: 7,
            strokeOpacity: 1,
          });

          polyline.setMap(mapInstance);
        });

        if (cancelled) {
          newPolylines.forEach((polyline) => {
            polyline.setMap(null);
          });

          return;
        }

        // Remove previous route
        polylineRefs.current.forEach((polyline) => {
          polyline.setMap(null);
        });

        // Save new route
        polylineRefs.current = newPolylines;

        lastRouteOriginRef.current = captainLocation;
        lastDestinationRef.current = userPosition;

        // Show both locations and the complete route
        const bounds = new window.google.maps.LatLngBounds();

        bounds.extend(captainLocation);
        bounds.extend(userPosition);

        mapInstance.fitBounds(bounds, 60);

        console.log("New driving route displayed successfully.");
      } catch (err) {
        console.error("Routes API error:", err);
      }
    };

    calculateRoute();

    return () => {
      cancelled = true;
    };
  }, [captainLocation, userPosition, mapInstance]);

  // Remove polylines when component unmounts
  useEffect(() => {
    return () => {
      polylineRefs.current.forEach((polyline) => {
        polyline.setMap(null);
      });

      polylineRefs.current = [];
    };
  }, []);

  return (
    <div className="captain-tracking-page">
      <div className="captain-tracking-header">
        <h1 className="captain-tracking-logo">
          <span className="get">get</span>
          <span className="cylinder">Cylinder</span>
        </h1>

        <p>Navigate To Customer</p>
      </div>

      <div className="captain-map-container">
        <LoadScript
          googleMapsApiKey={
            import.meta.env.VITE_GOOGLE_MAPS_API_KEY
          }
        >
          {captainLocation && userPosition && (
            <GoogleMap
              mapContainerStyle={mapContainerStyle}
              center={captainLocation}
              zoom={15}
              onLoad={(map) => {
                setMapInstance(map);

                setIcons({
                  captain: {
                    url: "https://res.cloudinary.com/dftacepnw/image/upload/v1781441948/edited-photo_komop5.png",

                    scaledSize: new window.google.maps.Size(70, 70),
                  },

                  user: {
                    url: "https://res.cloudinary.com/dftacepnw/image/upload/v1781459080/pngtree-3d-profile-icon-png-image_16279302-removebg-preview_upuiqp.png",

                    scaledSize: new window.google.maps.Size(55, 55),
                  },
                });
              }}
              onUnmount={() => setMapInstance(null)}
            >
              <Marker
                position={captainLocation}
                icon={icons?.captain}
              />

              <Marker
                position={userPosition}
                icon={icons?.user}
              />
            </GoogleMap>
          )}
        </LoadScript>
      </div>

      <div className="reached-section">
        <button
          className="reached-btn"
          onClick={() => {
            navigate("/captains/reached");
          }}
        >
          Reached Customer
        </button>
      </div>
    </div>
  );
};

export default LiveTrackForCaptain;
