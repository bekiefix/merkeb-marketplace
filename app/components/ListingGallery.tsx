import { useState } from "react";
import { useT } from "../i18n/useT";

type GalleryImage = { id: string; url: string; thumbUrl: string; width: number | null; height: number | null };

// Big photo with small thumbnails underneath.
export function ListingGallery({ images, title }: { images: GalleryImage[]; title: string }) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const current = images[Math.min(index, images.length - 1)];

  return (
    <div>
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-2xl bg-white sm:aspect-[4/3]">
        <img
          src={current.url}
          alt={title}
          width={current.width ?? undefined}
          height={current.height ?? undefined}
          decoding="async"
          className="h-full w-full object-contain"
        />
      </div>
      {images.length > 1 && (
        <ul className="mt-3 flex gap-2 overflow-x-auto">
          {images.map((img, i) => (
            <li key={img.id}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={t("gallery.show_photo", { n: i + 1 })}
                aria-current={i === index}
                className={`h-16 w-16 overflow-hidden rounded-xl border-2 sm:h-20 sm:w-20 ${
                  i === index ? "border-gold-400" : "border-transparent opacity-70 hover:opacity-100"
                }`}
              >
                <img src={img.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
