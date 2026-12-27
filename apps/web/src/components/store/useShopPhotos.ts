import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** Copies a store's own pictures here as files, or says why one could not be read. */
export function useShopPhotos(environmentId: EnvironmentId) {
  const gt = useGT();
  const messages = useMessages();
  const read = useAtomCommand(serverEnvironment.studioPrice, {
    label: "store picture",
    reportFailure: false,
  });
  return async (shopId: string, urls: ReadonlyArray<string>): Promise<File[] | string> => {
    const files: File[] = [];
    for (const url of urls) {
      const answer = await read({ environmentId, input: { type: "shop.image", shopId, url } });
      const image = answer._tag === "Success" ? answer.value.shopImage : undefined;
      if (!image)
        return (
          (answer._tag === "Failure"
            ? thrownErrorMessage(squashAtomCommandFailure(answer), messages)
            : null) ?? gt`This picture could not be read.`
        );
      const bytes = Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0));
      files.push(new File([bytes], image.name, { type: image.mimeType, lastModified: 0 }));
    }
    return files;
  };
}
