import { useEffect, useState } from 'react';
import { resolveAuthorId } from './authorId';
import { useWorkspace } from '../workspace/WorkspaceProvider';

export function useAuthorId(): string {
  const { workspacePath } = useWorkspace();
  const [authorId, setAuthorId] = useState('You');

  useEffect(() => {
    let active = true;
    void resolveAuthorId(workspacePath).then((name) => {
      if (active) setAuthorId(name);
    });
    return () => { active = false; };
  }, [workspacePath]);

  return authorId;
}
