import { Layout } from './components/Layout';
import { AboutPage } from './pages/About';
import { CartPage } from './pages/Cart';
import { CheckoutPage } from './pages/Checkout';
import { ContactPage } from './pages/Contact';
import { DeliveryPage } from './pages/Delivery';
import { HomePage } from './pages/Home';
import { NotFoundPage } from './pages/NotFound';
import { OrderPage } from './pages/Order';
import { ProductPage } from './pages/Product';
import { ProductsPage } from './pages/Products';
import { TrackPage } from './pages/Track';
import { useLocation } from './router';
import { ShopProvider } from './shop';

// كشخة's online store (ADR-024): every page shares the header, the footer and the cart.
export function App() {
  return (
    <ShopProvider>
      <Layout>
        <Page />
      </Layout>
    </ShopProvider>
  );
}

function Page() {
  const { route } = useLocation();
  switch (route.name) {
    case 'home':
      return <HomePage />;
    case 'products':
      return <ProductsPage />;
    case 'product':
      return <ProductPage key={route.slug} slug={route.slug} />;
    case 'cart':
      return <CartPage />;
    case 'checkout':
      return <CheckoutPage />;
    case 'order':
      return <OrderPage key={route.token} token={route.token} />;
    case 'track':
      return <TrackPage />;
    case 'about':
      return <AboutPage />;
    case 'delivery':
      return <DeliveryPage />;
    case 'contact':
      return <ContactPage />;
    case 'notFound':
      return <NotFoundPage />;
  }
}
