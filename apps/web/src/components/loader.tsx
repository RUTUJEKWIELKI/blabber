import { useI18n } from "@/lib/i18n";
import { RoomMark } from "./common-room-masthead";

export default function Loader({ sessionCheck = false, embedded = false }: { sessionCheck?: boolean; embedded?: boolean }) {
  const { t } = useI18n();
  const status = t(sessionCheck ? "common.checkingSession" : "common.loading");
  return (
    <div role="status" aria-busy="true" aria-label={status} className={embedded ? "room-loader" : "room-loader room-loader-standalone"}>
      <div aria-hidden="true" className="room-loader-heading">
        <RoomMark className="size-12 shrink-0" />
        <span className="room-loader-line" />
      </div>
      <p aria-hidden="true" className="text-center text-sm font-medium text-muted-foreground">{status}</p>
      <div aria-hidden="true" className="room-loader-sheet">
        {[0, 1, 2].map((row) => (
          <div className="room-loader-row" key={row}>
            <i />
            <span><b /><b /></span>
          </div>
        ))}
      </div>
    </div>
  );
}
