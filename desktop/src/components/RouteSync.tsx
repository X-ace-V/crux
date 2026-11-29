import { useEffect, memo} from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useRouteInfo } from '../context/WorkspaceContext';

const RouteSync = () => {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const setRouteInfo = useRouteInfo();

  useEffect(() => {
    setRouteInfo({
      urlSessionId: sessionId,
      navigate,
      locationPathname: location.pathname,
    });
  }, [sessionId, navigate, location.pathname, setRouteInfo]);

  return null;
};

export default memo(RouteSync);
