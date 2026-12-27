// Use the same Fieldwork mark as the web application.
import appIconUrl from "../../../../assets/fieldwork/web-apple-touch-180.png";

export function FieldworkAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
