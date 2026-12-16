// The SVGs share a neutral view of the pedal from slightly above the heel.
// Tilt the tread about its transverse axle, foreshorten it toward that view,
// then apply perspective so the raised end widens as it approaches the player.
function treadProjection(angle: number) {
  const depth = Math.sin(angle);
  const projectedLength = Math.cos(angle) - 0.16 * depth;
  return `perspective(295cqw) matrix3d(1,0,0,0, 0,${projectedLength},${depth},0, 0,0,1,0, 0,0,0,1)`;
}

export function WahRockerArtwork({ base, tread, position }: {
  base: string;
  tread: string;
  position: number;
}) {
  // Ease the visual tilt toward the toe stop. The full sweep still reaches 1,
  // while both halves share the same angular velocity at the central hinge.
  const toeDownTravel = Math.max(0, 2 * position - 1);
  const angle = (position - 0.5) * Math.PI / 3 * (1 - 0.4 * toeDownTravel);
  // The lower edge tilts less than the grip. Its exposed silhouette and the contact
  // shadow change ends at mid-travel, while the base and the axle stay stationary.
  return <div className="wah-rocker-art" data-wah-position={position} aria-hidden="true">
    <img data-wah-base src={base} alt="" draggable={false} />
    <img className="wah-rocker-shadow" src={tread} alt="" draggable={false}
      style={{ transform: `translate(.6cqw, 1.4cqw) ${treadProjection(angle * 0.35)}` }} />
    <img className="wah-rocker-edge" src={tread} alt="" draggable={false}
      style={{ transform: `translateY(.7cqw) ${treadProjection(angle * 0.76)}` }} />
    <img data-wah-tread src={tread} alt="" draggable={false}
      style={{ transform: treadProjection(angle) }} />
  </div>;
}
