import React, { useState, useEffect, useContext, useRef } from "react";
import { useNavigate } from "react-router-dom";
import "./LiveTrackForUser.css";

import {
  LoadScript,
  GoogleMap,
  Marker,
} from "@react-google-maps/api";

import { SocketContext } from "../contexts/SocketContext";
import { UserDataContext } from "../contexts/UserContxt";

const containerStyle = {
  width: "100%",
  height: "100%",
};

const LiveTracking = () => {
  const navigate = useNavigate();

  const { socket } = useContext(SocketContext);
  const { user } = useContext(UserDataContext);

  const [driverReady, setDriverReady] = useState(false);

  const [captainLocation, setCaptainLocation] = useState(null);

  const [userPosition, setUserPosition] = useState(null);

  const [otp, setOtp] = useState(null);

  const [icons, setIcons] = useState(null);
  const [mapInstance, setMapInstance] = useState(null);
  const routePolylines = useRef([]);
  const lastRouteOrigin = useRef(null);

  // Get user coordinates and OTP
  useEffect(() => {
    if (!user?.address) return;

    const fetchCoordinates = async () => {
      try {
        const res = await fetch(
          `${
            import.meta.env.VITE_BASE_URL
          }/maps/get-coordinates?address=${encodeURIComponent(user.address)}`,
          {
            headers: {
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
          },
        );

        const data = await res.json();

        setUserPosition({
          lat: data.lat,
          lng: data.lng,
        });
      } catch (err) {
        console.log(err);
      }
    };

    const getOtp = async () => {
      try {
        const res = await fetch(
          `${import.meta.env.VITE_BASE_URL}/users/get-otp`,
          {
            headers: {
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
          },
        );

        const temp = await res.json();

        setOtp(temp);
      } catch (err) {
        console.log(err);
      }
    };

    fetchCoordinates();
    getOtp();
  }, [user]);

  // Socket listeners
  useEffect(() => {
    if (!socket || !user?._id) return;

    const registerUserSocket = () => {
      socket.emit("join", {
        userId: user._id,
        userType: "user",
      });
    };

    registerUserSocket();
    socket.on("connect", registerUserSocket);

    const locationHandler = (data) => {
      if (String(data.userId) === String(user._id)) {
        setCaptainLocation({
          lat: data.locationData.lat,
          lng: data.locationData.lng,
        });

        setDriverReady(true);
      }
    };

    socket.on("payment_completed", () => {
      navigate("/users/successful");
    });

    // const reachedHandler = (data) => {
    //   if (data.userId === user._id) {
    //     navigate("/users/successful");
    //   }
    // };

    socket.on("otp_verified", () => {
      navigate("/users/home");
    });

    socket.on("locaton_update_from_captain_throught_server", locationHandler);

    //socket.on("reached", reachedHandler);

    return () => {
      socket.off(
        "locaton_update_from_captain_throught_server",
        locationHandler,
      );
      socket.off("connect", registerUserSocket);

      //socket.off("reached", reachedHandler);
    };
  }, [socket, user, navigate]);

  // Draw the route after the map and both locations are ready.
  useEffect(() => {
    if (!window.google || !mapInstance || !captainLocation || !userPosition) {
      return;
    }

    const previousOrigin = lastRouteOrigin.current;
    if (previousOrigin) {
      const toRadians = (degrees) => (degrees * Math.PI) / 180;
      const latitudeDelta = toRadians(captainLocation.lat - previousOrigin.lat);
      const longitudeDelta = toRadians(captainLocation.lng - previousOrigin.lng);
      const distance =
        6371000 *
        2 *
        Math.asin(
          Math.sqrt(
            Math.sin(latitudeDelta / 2) ** 2 +
              Math.cos(toRadians(previousOrigin.lat)) *
                Math.cos(toRadians(captainLocation.lat)) *
                Math.sin(longitudeDelta / 2) ** 2,
          ),
        );

      if (distance < 50) return;
    }

    let cancelled = false;

    const drawRoute = async () => {
      try {
        const { Route } = await window.google.maps.importLibrary("routes");
        if (cancelled) return;

        const { routes } = await Route.computeRoutes({
          origin: captainLocation,
          destination: userPosition,
          travelMode: "DRIVING",
          fields: ["path"],
        });
        if (cancelled) return;

        if (!routes?.length) {
          console.warn("No driving route found between the captain and customer.");
          return;
        }

        const newPolylines = routes[0].createPolylines();
        newPolylines.forEach((polyline) => {
          polyline.setOptions({
            strokeColor: "#2E7D32",
            strokeWeight: 7,
            strokeOpacity: 1,
          });
          polyline.setMap(mapInstance);
        });

        routePolylines.current.forEach((polyline) => polyline.setMap(null));
        routePolylines.current = newPolylines;
        lastRouteOrigin.current = captainLocation;

        const bounds = new window.google.maps.LatLngBounds();
        bounds.extend(captainLocation);
        bounds.extend(userPosition);
        mapInstance.fitBounds(bounds, 60);
      } catch (error) {
        console.error("Failed to calculate customer tracking route:", error);
      }
    };

    drawRoute();
    return () => {
      cancelled = true;
    };
  }, [captainLocation, userPosition, mapInstance]);

  useEffect(
    () => () => {
      routePolylines.current.forEach((polyline) => polyline.setMap(null));
      routePolylines.current = [];
    },
    [],
  );

  if (!driverReady || !captainLocation || !userPosition) {
    return (
      <div className="tracking-page">
        <div className="tracking-header">
          <h1 className="tracking-logo">
            <span className="get">get</span>
            <span className="cylinder">Cylinder</span>
          </h1>

          <p>Live Delivery Tracking</p>
        </div>

        <div className="tracking-loading">
          <div className="tracking-loading-card">
            <div className="truck-icon">
              <img
                src="https://res.cloudinary.com/dftacepnw/image/upload/v1781441948/edited-photo_komop5.png"
                alt="Truck"
              />
            </div>

            <h2>Driver is not ready yet</h2>

            <p>Waiting for driver's live location...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tracking-page">
      <div className="tracking-header">
        <h1 className="tracking-logo">
          <span className="get">get</span>
          <span className="cylinder">Cylinder</span>
        </h1>

        <p>Live Delivery Tracking</p>
      </div>

      <div className="otp-display">
        OTP : <span>{otp}</span>
      </div>

      <div className="tracking-map-container">
        <LoadScript googleMapsApiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY}>
          <GoogleMap
            mapContainerStyle={containerStyle}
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
            <Marker position={captainLocation} icon={icons?.captain} />

            <Marker position={userPosition} icon={icons?.user} />

          </GoogleMap>
        </LoadScript>
      </div>
    </div>
  );
};

export default LiveTracking;
