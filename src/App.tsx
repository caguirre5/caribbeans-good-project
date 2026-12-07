import './App.css'
import { Route, Routes } from 'react-router-dom'
import { lazy, Suspense } from 'react'
import Home from './pages/Main/Home'
import { AuthProvider } from './contexts/AuthContext';

import CookieConsentBanner from './pages/Legal/CookieConsentBanner'
import RouteErrorBoundary from './components/RouteErrorBoundary'
import AuthReady from './components/AuthReady'
import LoadingScreenBoundary from './components/LoadingScreenBoundary'
import SiteNavigationProvider from './components/SiteNavigationProvider'
import RoutePending from './components/RoutePending'

const Landing = lazy(() => import('./pages/ICE/Landing'));
const CoffeeProcess = lazy(() => import('./pages/ICE/CoffeeProcess'));
const FAQs = lazy(() => import('./pages/ICE/FAQs'));
const VRExperience = lazy(() => import('./pages/ICE/VRExp'));
const ICE = lazy(() => import('./pages/ICE/ICE'));
const ClientsForm = lazy(() => import('./pages/Forms/ClientsForm'));
const Contact = lazy(() => import('./pages/Main/Contact'));
const About = lazy(() => import('./pages/Main/About'));
const Ethos = lazy(() => import('./pages/Main/Ethos'));
const Roasters = lazy(() => import('./pages/Main/Roasters'));
const Subscribe = lazy(() => import('./pages/Main/Subscribe'));
const Terms = lazy(() => import('./pages/Legal/termsPage'));
const Login = lazy(() => import('./pages/Auth/Login'));
const Signup = lazy(() => import('./pages/Auth/Signup'));
const ProtectedRoutes = lazy(() => import('./ProtectedRoutes'));
const PdfViewer = lazy(() => import('./pages/Legal/PdfViewer'));
const Testing = lazy(() => import('./components/Testing'));

function RouteLoading() {
  return <RoutePending />;
}

function App() {

  return (
    <AuthProvider> {/* Envuelve todo en AuthProvider */}
      <SiteNavigationProvider>
      <LoadingScreenBoundary>
      <div className='app-container overflow-x-hidden'>
        <RouteErrorBoundary>
        <Suspense fallback={<RouteLoading />}>
        <Routes>
          <Route path='/' element={<Home />} />
          <Route path='/Contact' element={<Contact />} />
          <Route path='/About' element={<About />} />
          <Route path='/Ethos' element={<Ethos />} />
          <Route path='/Roasters' element={<Roasters />} />
          <Route path='/Subscribe' element={<Subscribe />} />
          <Route path='/ICEHome' element={<Landing />} />
          <Route path='/ICE' element={<ICE />} />
          <Route path='/CoffeeProcess' element={<CoffeeProcess />} />
          <Route path='/FAQs' element={<FAQs />} />
          <Route path='/VRExperience' element={<VRExperience />} />
          <Route path='/Join' element={<ClientsForm />} />
          <Route path='/Legal/PrivacyPolicy' element={<Terms />} />
          <Route path='/Legal/IPTerms' element={<Terms />} />
          <Route path='/Legal/SalesTerms' element={<Terms />} />
          <Route path='/*' element={<AuthReady fallback={<RouteLoading />}><ProtectedRoutes /></AuthReady>} />
          <Route path='/login' element={<Login />} /> {/* Ruta de Login */}
          <Route path='/signup' element={<Signup />} /> {/* Ruta de Signup */}
          <Route path='/pdf-viewer' element={<PdfViewer />} />
          <Route path='/testing-route' element={<Testing/>} />
        </Routes>
        </Suspense>
        </RouteErrorBoundary>
        
        <CookieConsentBanner />
      </div>
      </LoadingScreenBoundary>
      </SiteNavigationProvider>
    </AuthProvider>
  );
}

export default App;
