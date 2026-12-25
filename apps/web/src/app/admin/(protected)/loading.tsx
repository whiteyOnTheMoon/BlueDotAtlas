// Loading UI for admin pages only. The session is verified in proxy.ts before rendering (064).
export default function Loading() {
  return (
    <main className="container status-screen loading" role="status">
      Loading BlueDotAtlas…
    </main>
  );
}
