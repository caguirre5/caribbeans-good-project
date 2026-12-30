import { useState, useEffect } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";

type MapProps = {
  date: string;
  coordinates: [number, number];
  showMarker: boolean;
};
// const customIcon = new L.DivIcon({
//   className: "",
//   html: `
//     <div class="w-[180px] h-[180px] bg-none border-[2px] border-white rounded-full shadow-md"></div>
//   `,
//   iconSize: [90, 90], // Tamaño del icono
//   iconAnchor: [90, 90], // Anclaje en el centro del círculo
// });
const customIcon = new L.DivIcon({
  className: "",
  html: `<div class="w-[12px] h-[12px] bg-[#e6a318] border-[1px] border-white rounded-full shadow-md"></div>`,
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

function FitSatelliteMap() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

const MapComponent = ({ date, coordinates, showMarker }: MapProps) => {
  return (
    <div className="relative isolate aspect-square min-h-[250px] max-h-[480px] w-full overflow-hidden rounded-md">
      <MapContainer center={coordinates}
        zoom={window.innerWidth < 768 ? 8 : 9}
        style={{ position: 'absolute', inset: 0 }}
        dragging={false} 
        scrollWheelZoom={false} 
        doubleClickZoom={false} 
        touchZoom={false} 
        zoomControl={false}  
      >
        <FitSatelliteMap />
        <TileLayer
          url={`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`}
          attribution="NASA GIBS"
        />
        {showMarker && (
          <Marker position={coordinates} icon={customIcon}>
            <Popup>Farm location</Popup>
          </Marker>
        )}
      </MapContainer>
    </div>
  );
};

type SatelliteMapsProps = {
  coordinates: [number, number];
};

const SatelliteMaps = ({ coordinates }: SatelliteMapsProps) => {
  const [showMarker, setShowMarker] = useState(true);

  const mapData = [
    { date: "2022-03-06", label: "2022" },
    { date: "2023-02-07", label: "2023" },
    { date: "2024-02-10", label: "2024" },
  ];

  return (
    <div className="w-full min-w-0 flex flex-col">
      <button
        className="order-2 lg:order-1 bg-[#044421] text-white text-xs tracking-widest p-4 flex justify-center items-center w-full lg:w-64 rounded-full cursor-pointer mt-8 lg:mb-8"
        onClick={() => setShowMarker((prev) => !prev)}
      >
        {showMarker ? "Hide" : "Show"} farm marker
      </button>

      <div className="order-1 lg:order-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-4">
        {mapData.map((map, index) => (
          <div key={index} className="min-w-0">
            <h3 className="text-lg font-semibold text-center mb-2">{map.label}</h3>
            <MapComponent date={map.date} coordinates={coordinates} showMarker={showMarker} />
          </div>
        ))}
      </div>
    </div>

  );
};

export default SatelliteMaps;



