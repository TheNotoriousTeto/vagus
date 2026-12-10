import { useApp } from '../app';
import { Card, Switch } from '../components';

export function SettingsScreen() {
  const app = useApp();
  return (
    <main class="screen">
      <h1 class="large-title">Settings</h1>
      <Card>
        <div class="row between">
          <span>Demo data</span>
          <Switch label="Demo data" checked={app.demo} onChange={(v) => app.setDemo(v)} />
        </div>
      </Card>
    </main>
  );
}
