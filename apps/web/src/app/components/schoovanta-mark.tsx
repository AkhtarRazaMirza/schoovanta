import Image from 'next/image';

type SchoovantaMarkProps = { className?: string };

export function SchoovantaMark({ className = '' }: SchoovantaMarkProps) {
  return (
    <span className={`schoovanta-mark ${className}`.trim()} aria-hidden="true">
      <Image
        className="schoovanta-mark-image mark-light"
        src="/brand/schoovanta-mark.svg"
        alt=""
        width={38}
        height={38}
      />
      <Image
        className="schoovanta-mark-image mark-dark"
        src="/brand/schoovanta-mark-dark.svg"
        alt=""
        width={38}
        height={38}
      />
      <Image
        className="schoovanta-mark-image mark-hover-light"
        src="/brand/schoovanta-mark-hover.svg"
        alt=""
        width={38}
        height={38}
      />
      <Image
        className="schoovanta-mark-image mark-hover-dark"
        src="/brand/schoovanta-mark-hover-dark.svg"
        alt=""
        width={38}
        height={38}
      />
    </span>
  );
}
