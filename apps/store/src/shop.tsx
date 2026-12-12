import { createContext, useContext, useState, type ReactNode } from 'react';
import { api, type Catalogue, type Currency, type Info } from './api';
import { useLoad } from './hooks';

// What every page shares: the catalogue, the store's details and the customer's currency.

interface Shop {
  catalogue: Catalogue | undefined;
  catalogueError: unknown;
  info: Info | undefined;
  /** What prices are shown in: dollars only when the owner has set a rate. */
  currency: Currency;
  dollars: boolean;
  setCurrency: (c: Currency) => void;
  whatsapp: string | null;
}

const ShopContext = createContext<Shop | null>(null);
const CURRENCY = 'kashkha.currency';

export function ShopProvider({ children }: { children: ReactNode }) {
  const catalogue = useLoad(api.catalogue, 'catalogue');
  const info = useLoad(api.info, 'info');
  const [chosen, setChosen] = useState<Currency>(() => {
    try {
      return localStorage.getItem(CURRENCY) === 'USD' ? 'USD' : 'SYP';
    } catch {
      return 'SYP';
    }
  });
  const dollars = info.data?.dollars ?? catalogue.data?.dollars ?? false;

  const value: Shop = {
    catalogue: catalogue.data,
    catalogueError: catalogue.error,
    info: info.data,
    currency: dollars ? chosen : 'SYP',
    dollars,
    setCurrency: (c) => {
      try {
        localStorage.setItem(CURRENCY, c);
      } catch {
        // Kept for this visit only.
      }
      setChosen(c);
    },
    whatsapp: info.data?.whatsapp ?? catalogue.data?.whatsapp ?? null,
  };
  return <ShopContext value={value}>{children}</ShopContext>;
}

export function useShop(): Shop {
  const shop = useContext(ShopContext);
  if (!shop) throw new Error('useShop outside ShopProvider');
  return shop;
}

export const whatsappLink = (number: string, text: string) =>
  `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
