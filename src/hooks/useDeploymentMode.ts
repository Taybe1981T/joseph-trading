import { useEffect, useState } from 'react';
import {
  DEPLOYMENT_MODE_EVENT,
  readDeploymentState,
  type DeploymentState,
} from '../services/deploymentMode';

/** React view of the cached deployment state, kept live by the Firestore sync. */
export function useDeploymentMode(): DeploymentState {
  const [state, setState] = useState<DeploymentState>(() => readDeploymentState());

  useEffect(() => {
    const update = () => setState(readDeploymentState());
    window.addEventListener(DEPLOYMENT_MODE_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(DEPLOYMENT_MODE_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);

  return state;
}
