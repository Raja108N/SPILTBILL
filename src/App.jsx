import Auth from './components/Auth';
import Dashboard from './components/Dashboard';
import Layout from './components/Layout';
import Toast from './components/Toast';
import { AppProvider, useAppStore } from './store/AppStore';

const Main = () => {
    const { currentUser } = useAppStore();
    return (
        <Layout>
            {currentUser ? <Dashboard /> : <Auth />}
            <Toast />
        </Layout>
    );
};

function App() {
    return (
        <AppProvider>
            <Main />
        </AppProvider>
    );
}

export default App;
