import type { Card } from '../api';
import { Link, Money, Photo, Skeleton, productPath } from './ui';

export function ProductCard({ card, eager = false }: { card: Card; eager?: boolean }) {
  return (
    <Link to={productPath(card.slug)} className="group block animate-rise">
      <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-sand-deep">
        <Photo
          id={card.photoId}
          alt={card.title}
          eager={eager}
          className="group-hover:scale-[1.03]"
        />
        {!card.available && (
          <span className="absolute start-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-charcoal-dark backdrop-blur">
            نفدت الكمية
          </span>
        )}
      </div>
      <div className="px-1 pt-3">
        <p className="text-xs text-ink-muted/80">{card.category.name}</p>
        <h3 className="mt-0.5 line-clamp-2 font-semibold leading-7 text-charcoal-dark transition group-hover:text-bronze-dark">
          {card.title}
        </h3>
        <p className="mt-1 font-bold text-charcoal-dark">
          {card.priceFrom && <span className="text-sm font-medium text-ink-muted">من </span>}
          <Money price={card.price} />
        </p>
      </div>
    </Link>
  );
}

export function ProductGrid({ cards, eagerCount = 0 }: { cards: Card[]; eagerCount?: number }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4">
      {cards.map((c, i) => (
        <ProductCard key={c.slug} card={c} eager={i < eagerCount} />
      ))}
    </div>
  );
}

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <Skeleton className="aspect-[3/4] rounded-2xl" />
          <Skeleton className="mt-3 h-3 w-1/3" />
          <Skeleton className="mt-2 h-4 w-3/4" />
          <Skeleton className="mt-2 h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}
