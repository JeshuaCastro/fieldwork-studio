# Studio

Make many versions of a video at once, keep the good ones, and see how they did after you post them.

## Start

**Today** shows what needs you. **Chats** are your agent threads. **Studio** holds your projects.

On a new workspace, choose **Edit footage**, **Import products**, import a finished video or open the sample. You can start locally without an agent or store account. The setup checklist can be completed in any order or hidden. In the npm version, run `fieldwork doctor --studio` to check the host’s video encoder, ZIP support and optional editor tools. This guide covers the browser and local desktop builds. Features that require a desktop window or native menus are specific to the desktop build.

In Studio, choose **Video**, **Image** or **Agent** above the composer. It follows your Chat width setting. The company menu, **New project** and **Schedule task** are in the title bar. Write a prompt or paste or drop pictures. For video, choose whether a single picture is a starting frame or a reference when the model supports both. Several pictures become references.

- For video or image generation, select a model and choose **Generate video** or **Generate image**. Review the provider's cost before confirming. Use the sliders beside the model name to change its settings in place. Each model exposes its own controls, such as duration, aspect ratio, resolution and sound. Choose **Open in editor** for a comparison. GPT Image through Codex sends the request directly to the linked chat.
- Choose **Agent** to set up a new project or search for an existing one. **Ask agent** opens the project's linked chat, creating one if needed. The workspace determines which local files and skills the agent can use.
- Open the model picker to choose a reasoning effort when the model supports it. Use **Commands** or **Skills** in an empty prompt. You can also type `/` to browse commands, `/model` to change models or `$` to find skills. Use the arrow keys and Enter or Tab to pick a suggestion. Escape closes the menu.
- **Edit footage** opens a [video timeline](#edit-a-video) for footage, photos and sound. For a product video, start with the variant and photos in **Store**. You can make the whole edit locally without a model.
- **Import finished video** opens an MP4, MOV or WebM in Videos for review and scheduling. To use footage as a take instead, drop it on the empty Make canvas.

### Make a video from a product export

1. In **Today** or **Store** choose **Import products**. Pick a Shopify or WooCommerce product CSV with English headings, up to 4 MiB and 10,000 rows. The example is a good way to try this with your own media. Keep SKUs as text to preserve leading zeros.
2. Choose **Match local media** and select the photos and clips you own. Fieldwork checks local filenames against catalog image filenames and SKUs. The CSV stays in the browser. Fieldwork never downloads its image URLs. Check the match, especially when variants share an image. You can also select a product first and choose **Add photos or clips**.
3. Search for the variant by name or SKU. Confirm the price and three-letter currency before enabling the optional price overlay. The file can be stale and the base or regular price may differ from the checkout price. Review stock and regional discounts in the store. Use an HTTPS product link if you want one.
4. Choose **Edit product video** to send the selected files and product details to your Fieldwork host. Review the order, crop, titles and sound, then render. Repeat for another variant without changing anything in the store.

### Your company and projects

Choose **Set up company** in Today or Studio, or **New company** from the current company’s menu. Fieldwork opens a regular thread in Chats and sends your default agent a short setup request. If you haven't connected a chat provider yet, Fieldwork opens provider settings first.

Paste a public website or introduce your company in the usual composer. The agent can read the site if it has web access. It can ask about your voice, audience, social accounts and goals one question at a time. You can leave and return through Chats or the same setup button. To start over, archive the unfinished thread and choose setup again.

Choose **Review company** in the thread header. The side panel keeps the conversation available while you check what the agent understood. Agents with the Studio tools can record your audience, voice, claims to avoid, accent color, starting mode and goal. If the agent cannot use the tool, the panel starts from the conversation and suggests defaults from English keywords.

Use **Edit** to correct anything before saving. To revise in chat, send a correction, then choose **Update review and keep my edits** after the agent answers. If the agent replied without updating the proposal, check the earlier draft against your last messages before approving it. Unapproved proposals are available for 30 days. **Add cover** stores a preview on this device. It is separate from generation inputs. **Create company** saves the profile and opens Studio. The setup chat stays in Chats under the company name unless you renamed it yourself.

The agent leaves project direction to you. If you asked it to save a specific brief during setup, **Load saved brief** copies it into the empty composer before your first project. You can edit it before starting.

**Brand** opens the company kit. From the Studio composer, choose **Edit** to save up to five colors, typography notes and visual direction. The first swatch sets the accent. Select a detail to insert it into a manual prompt in Studio or an unlocked shot. You can edit the text before generating. In Agent mode, check which details to append to your message. The linked agent can still read the project’s company profile through Studio. The cover stays on this device and is separate from model inputs.

**Presets** saves your prompt, mode, media model and its settings, and look for reuse within the company. Files are excluded. Choose a preset to load it for editing, or ask the agent in a linked project to save a named preset from your words. Loading one never runs a model. A preset with an unavailable model uses an available selection, so check the model before generating.

**Look** sets style, camera, colour and light. Choose a photograph or enter your own words. For video, paste multiple lines and enable **One shot per line** to create an editable sequence of up to 48 shots. The look applies to the sequence and pictures attach to the first shot. Leave the box clear to keep a multiline prompt together. **Try a variation** in the shot editor copies the prompt and available settings. **Use this** changes which variation the shot uses.

**Apps** opens creative provider tools for the chosen project. Connect a provider or choose a project to see its tools. **Schedule task** in Studio or Today adds a dated project reminder. On Today, open it to edit or delete it, or mark it done. You can also ask the linked agent for a reminder. Scheduling a task does not run a model or publish a post.

Switch companies from the menu beside **Create** or the day of the week. Projects, schedules, results and saved workflows follow that choice. This filters your view within a workspace. Agent providers and the chat sidebar are shared. **Company settings** changes defaults for new work and leaves existing project goals intact.

Choose **New project** to set a name, first shot and metric before generating. You can also use the composer directly. Once you save a shot as a workflow, **Workflows** appears beside project search. Change the inputs you need and add a draft shot to a new or existing project.

Search **Projects** by name or brand. Grid and list views keep the most recently edited work first, with samples at the end. Press Escape in the search field to clear a filter. Inside a project, use the library icon beside Chat to find references, workflows and previous decisions.

Outside the command menu, Enter adds a line. Command+Enter or Ctrl+Enter runs the primary action. An unsent Studio prompt and its pictures stay in the window while you visit another page. Create a draft before closing the window to save your work.

Open **Brief** in a project to set the audience, creative brief, objective, offer and destination. Assisted writing uses these details. You can still type your own prompt and send it as written. Change the measurement goal in Results.

## Plan your day

**Today** puts one thing in front of you: a post that is due, a price to approve, a launch that is ready to move, or an account that needs a sign-in. You can finish most of them there. Post the video, approve the price or tick off the task, and the next one takes its place. Pick anything from the list below it to do that first.

**This week** shows the next seven days of posts, tasks, new batches and results. Choose **Add** for a task or a series, or the plus on a day.

Under **Performance**, each post is compared with its previous week and other posts in the same project where data is available. The seven-day window ends two days ago in the brand’s time zone, or earlier if tracking ended. A post that is falling behind offers **Try a new opening**. One that is doing well offers **Make more like it**. Both open **UGC** with that video's recipe and new opening lines already written. New posts say **Too early to say** until they have enough numbers. Before setting up a company, **Show me a sample** lets you explore a separate example project.

## Play with ideas on the Board

A project opens on its **Board**. Each direction is one idea for the video, laid out as a row of frames. Press play, or Space, to watch a row with its words, clips and sound before anything is made.

- **New direction** asks your agent for another angle, or makes one on the spot: another order, starting at the end, faster, or a copy. The ones you have stay as they are.
- Choose the compare button on a row to play two ideas in step.
- Drag a frame to reorder it, or onto another row to copy it there. Type under a frame to change its name or the words over it.
- Select one or more frames to ask for a change to just those, or to start a new direction from them. Hold Command or Ctrl to select several.
- **Draw missing** asks your agent for the pictures a row still needs.
- **Film it as UGC**, in a row's menu, adds a direction where a person tells that idea to the camera, with the prompt written for you. The row stays as it was.
- **Make the video** makes one from that row and opens it in Videos.

Pictures and videos your agent saves in the project's chat folder appear under **From the chat**. A file or folder named like an empty frame fills it. Drag any other onto a frame, or choose **Add to board** for the whole row. A mockup that is only a web page has no picture to bring over, so ask your agent to put it on the board.

When converting a row into one UGC clip, the original sequence stays on the Board. If the selected model cannot include the entire cast, choose which references to keep or go back and switch models.

## Make UGC

Choose **Make UGC** on Studio, or **UGC** in any project.

1. Pick a product. Use one you saved, one from your connected store, or choose **New product**.
2. Pick who shows it. Four ready-made creators are there next to anyone you saved. They are drawn with AI and are not real people.
3. Choose **Write the prompt**, or type your own. The prompt sets the scene, what happens and what they say. You can change every word.
4. Choose **Review video cost**. You approve the price before anything is generated.

Your videos appear where the people and products were. Switch between **Takes** and **Cast** above them.

You do not need to prepare a background. The prompt describes a real place that suits the product. Pick a saved place only when you want the same one every time. Every pick is optional.

- To change direction, choose a kind of video, such as **Close-up**, **Unbox it** or **Solve a problem**, and the prompt is written again. Once you have a prompt, they are under **Try another kind**. **Put back what I had** returns your earlier words.
- To get the same video with someone else too, point at them and choose **Also make a version with**. The same works for products and places. The price covers every version.
- The model at the bottom right of the prompt writes it. Click it to choose another. It needs a signed-in provider such as Claude or Codex, and counts toward that provider's usage, not your video credits. Check that everything it says is true of your product.
- Once posts have results, prompts and lines are written with what did well and badly for that product, also in the company's other projects. Fieldwork says so under the prompt.

**More options** has the rest:

- **Several lines** makes one video for each opening line. **Write four for me** suggests them.
- **Copy a movement**, in **Arrange it myself**, takes a clip you own or may use. Your person and product take the place of what is in it, and its movement, camera and timing stay. Models that cannot do this say so.
- **Arrange it myself** opens the set, where everyone and everything stands at true size. Drag to move, use the corner to resize and the top handle to turn. **Use this layout** gives the arrangement to the model as a guide for framing. **Done** does the same if you moved something. To leave the framing to the model again, remove the layout picture beside the prompt settings.

Cutting a picture out works best on a plain background. For a busy photo, turn the cutout off or draw a clean view on its sheet.

### Keep people and products the same

Point at a person, product or place and choose **Open the sheet**. A sheet holds its different sides and close-ups, such as front, back, face and hands. Close-ups matter most for likeness, so Fieldwork sends those first. Add your own pictures or choose **Draw missing views**, look at the price, then keep the ones that are right. Fieldwork sends a model as many of them as it accepts.

To create someone who does not exist:

1. Choose **New person → Create someone** and describe them.
2. Choose **Draw a face** and approve the price. Draw as many as you like and pick one.
3. Give them a name and choose **Save person**. On their sheet, choose **Draw missing views** and approve one price for all of them, then keep the ones that are right.

If you added a ready-made person before they had close-ups, open their sheet and choose **Add 3 ready-made pictures**. This is free.

### Draw with Midjourney

Midjourney has no way for apps to generate with your account, and its terms do not allow automating it. So in the Fieldwork desktop app Midjourney opens in a window of its own. You generate there yourself, and Fieldwork takes care of the prompt and the pictures.

1. Choose **Draw them in Midjourney instead** in **New person → Create someone**, **Draw it in Midjourney** on a sheet, or the Midjourney button under an image prompt. Sign in the first time. The sign-in stays on this computer.
2. The prompt is already copied. Paste it, press Enter and wait for your pictures.
3. Open the one you like and download it. It appears on the right instead of in your Downloads folder.
4. For a person, do the same under **Portraits** and **Close-ups**. Add your full length picture in Midjourney as a reference, so the face stays the same.
5. Choose the button that says how many pictures you have, such as **Use 3 pictures**. A sheet is cut into named views. For an image, each picture becomes a take.

Agents cannot see or use this window. To remove the account from this computer, open Midjourney from **Connections** and choose **Sign out**. In a browser, Fieldwork copies the prompt and opens Midjourney in a new tab. Drop what you download onto the sheet.

Any picture with several views on one plain background works the same way, also under **New person → A photo or sheet**. Clothes close to the background colour and hard shadows on the floor are difficult to cut out cleanly.

Give products their real height, in centimetres or inches. Models guess the size when nobody tells them. **New product** starts from photos or from a product in your connected store.

## Make a batch

The panel beside your clips describes the next batch. Everything in it applies to every clip.

- Choose **Compare with another model** to add another. Each one makes the whole batch, and every account pays for its own models.
- Choose **Several lines** and paste a list. Each line is said, or done, in its own version. Four lines on two models make eight clips. One batch can hold up to 48.
- Type **@** to name a picture you added, or a saved product, person or place.
- **Look** sets the style, camera, colour and light from pictures, or in your own words.
- Save a product, person or place once and it stays the same in every shot. **Make more angles** prepares a set of reference pictures from the one you have.

Use **Review video cost** or **Review image cost** to get an estimate from each account. Nothing is spent until you approve that price, and only a person can approve it. If the total goes up, nothing runs until you look again.

Without an image account, GPT Image can make pictures through Codex and uses no creative credits.

## Choose the good ones

Clips are laid out with the same line in the same column, so you can compare models straight down. Move the pointer over a clip to play it.

- **Space** opens a clip, **K** keeps it and **X** skips it. Tick several and choose **Compare** to play up to four in step.
- **Change** brings a clip's whole recipe back to the panel. **New lines** does the same and leaves the list empty for new ideas.
- With clips you like ticked, **Make videos** saves one video for each.

Press **1** to **5** for **Board**, **UGC**, **Make**, **Videos** and **Results**, **C** to write, and **G** to see the steps as nodes.

## Work with your agent

Choose **Chat** in a project to talk to your agent beside the clips. It knows which clip you have selected, so “make this one warmer” works. It can write lines and prepare batches, which wait for you to approve.

## Run a series

A series makes a new batch on the days you choose. Open a batch's menu and choose **Repeat on a schedule**, or select **New series** on **Today**. Each episode uses the next ideas in the list, and Today tells you when they are running out.

- By default each episode is priced and waits for you.
- **Generate without asking me** lets a series spend up to the limit you set for each episode. An episode that costs more waits for you.
- Fieldwork has to be open on the computer that runs it. An episode missed while it was closed is made once when it opens again.
- A series makes the videos. You still choose what to post.

## Reuse creative work

Choose **Save as workflow** above the clips, or open **Library → Workflows** and choose **Save selected shot**. If you made batches, the version you chose is saved and the others are left out. The initial selection includes only fields you filled in. Name the workflow and expand **Choose what changes each time** to customize its inputs. A saved revision keeps the other settings. Applying it adds a draft shot and leaves the source intact. Review every changed step before running it. Archive unused workflows and restore them from **Archived**.

**Library → Decisions** searches this brand’s saved videos and past experiments. Inspect the evidence recorded at comparison time. A shot with known source media can be reused as a draft in the current campaign. Recheck rights and approvals before shipping.

## Connect your accounts

Open **Connections**, the plug at the top right of Today, Studio and Store. It lists your creative accounts, stores, posting profiles and Meta ad results, and shows which ones need you. When something needs an account you haven't connected, Fieldwork opens the right one for you. Creative accounts can also be managed under **Settings → Providers**.

- **Higgsfield** and **Fuser** open a sign-in page. Choose **Copy the link** to use another browser. Higgsfield needs a paid plan, and every run from Fieldwork uses credits, even on plans with unlimited runs.
- **ElevenLabs** asks for an API key from your ElevenLabs settings. The key stays on the computer that runs Fieldwork and is never shown again. To sign in instead, see [Signing in without a key](#signing-in-without-a-key).
- **Midjourney** opens in its own window, where you sign in and generate yourself. See [Draw with Midjourney](#draw-with-midjourney).
- **Artlist** needs a client ID before you can sign in. See the same section.

Each account shows the credits it has left. Refresh it there after you change your plan.

For **Meta Ads**, paste an access token and choose the ad account by name. If you connected Instagram with a token that has `ads_read`, choose **Use it for ads** instead of pasting it again.

### Bring in footage and photos

Open **Edit → Media → Find media** to add clips in playback order. Use **Library → Find media** to collect options first. You can mix sources, select up to 12 items and import up to 2 GiB at a time. Choose one **Editor.zip** by itself to reopen an editable cut. A selection expires in 30 minutes. Refresh the list and select again if it expires.

- **Wikimedia Commons** works without a key. Try “ocean waves”, filter by video and choose a shape. Open the source page to check the terms for the exact work. Use **Copy credit** to keep the creator, license and source with your handoff.
- **Pexels** and **Pixabay** use your own keys. Open **Manage account** and follow the setup link for [Pexels](https://www.pexels.com/api/) or [Pixabay](https://pixabay.com/api/docs/). Connecting checks the key with a sample search.
- For **Google Drive**, enable the [Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) and create a desktop OAuth client. Choose its JSON file in Fieldwork. The default access covers files created with or shared with this app. To read other existing files choose **Also read my existing Drive files**, then approve the wider read access.
- For **Dropbox**, create a [scoped app](https://www.dropbox.com/developers/apps/create) with App folder access. Enable `account_info.read`, `files.metadata.read`, `files.content.read` and `files.content.write`. Enter its app key, approve access and paste the code into Fieldwork. Put the files you want in the app folder.

Connections belong to the selected company. Disconnecting leaves imported media and remote files in place. Review usage rights before publication. A source credit records where an item came from. The creator or provider may require additional attribution or permissions.

## Add a person

Choose **New** in **Make UGC**, **Add someone to be in them** on Today, or the cast in a project. Start from a photo, or describe someone who does not exist and have a connected image account draw them. You see the price first. Say whether they are a real person who agreed or an AI character you may use, give them a name and save. They are ready to use in every project of that company.

Only add real people who agreed to appear in your videos, including videos made with AI.

## Use every tool

Open **Studio → Apps** and choose where the results should go. Pick a category to narrow the list, or search across categories. Select an account to filter by provider. **Made here** shows the tools you have run in this project.

In **Studio → Video**, press the length, shape or resolution beside the model to change it. Each setting has its own list, and you can type an exact length. The estimate covers all selected shots. The balance after generation is a projection. **Price on review** means the provider has not quoted this combination yet.

For a model that offers **Edit video** or **Extend video**, describe your change and choose a source clip. Play it back and check the settings before choosing **Review edit**. Importing a finished video is separate.

- **Make something.** Write what you want, add pictures or clips, and set the rest with the buttons under it. The small slider icon holds the less common settings.
- **Check before sending.** You see which account pays, which files leave this computer, and the price when the service gives one. Nothing is sent or charged until you confirm.
- **Send it to a shot.** Choose where the result goes before you make it, or use the wand on a finished result to put it on a shot, upscale it, reframe it, or give it a voice.
- **Browse.** Voices, presets, characters, music, and past work open as pictures and sounds. Play them, add them to your library, or use one in the next request.
- **Keep a character the same.** On a voice, trained face, or element, choose the wand, then **Keep for**, and a character from your library. They appear first the next time you choose one.
- **Speech on a shot.** Put a sound on a shot as its voice. The music and the clip's own sound drop under it.

Or ask in the chat: “Find a calm voice for Maya and write the opening line.” Your agent can look through every account and prepare a request. It waits in the chat for you to change, dismiss, or create. Only a person can approve one.

Billing, team access, and API settings stay in each service's own app. Fieldwork asks again before it deletes or publishes anything there.

- If a service stops answering, Fieldwork does not send the request again. Choose **Check**, or look at your history there and choose **It never ran**.
- A Higgsfield run cannot be cancelled once it has started.
- A preview from Artlist is not a license. Record your permission in the **Library** before you post.

### Track spending

Open **Usage → Limits** to refresh your creative accounts automatically. Each provider shows its last reported balance alongside confirmed Fieldwork charges this UTC month. The bar compares those two amounts. It excludes other apps’ spending and does not indicate an included monthly quota. Pending charges appear separately.

The Studio composer, model settings and preset preview show an estimate for the selected settings when available. Higgsfield can price settings without receiving your prompt or files. For multiple shots, the display multiplies a single estimate by the shot count. The final review checks prices again. A starting price is a lower bound. An unavailable estimate never means free.

- Checking a Fuser price can create or update a remote canvas. Check the workspace before asking for the price. Generation has its own approval.

### Signing in without a key

ElevenLabs and Artlist accept only apps they know. Give Fieldwork a public client ID, or the HTTPS address of a client metadata document, when you connect. The server can also supply them in `FIELDWORK_ELEVENLABS_CLIENT_ID` and `FIELDWORK_ARTLIST_CLIENT_ID`. Never enter a client secret or password there.

To use a document, host this on a domain you control and replace the example address with its own. Fieldwork uses PKCE and a new port on `127.0.0.1` for each sign-in, so the service must accept any loopback port.

```json
{
  "client_id": "https://studio.example.com/oauth/fieldwork.json",
  "client_name": "Fieldwork",
  "redirect_uris": ["http://127.0.0.1/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

See [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), [Higgsfield MCP](https://higgsfield.ai/mcp), [ElevenLabs MCP](https://elevenlabs.io/docs/eleven-api/resources/mcp-server), and [Artlist MCP](https://help.artlist.io/hc/en-us/articles/41279990271773-Artlist-MCP-Connect-VS-Code-to-Artlist).

## Edit a video

Open **Studio → Edit footage**. Drop photos and videos onto the timeline or choose them from **Media**. To start with an existing project, choose **Edit** in the project or **Edit timeline** on a saved video. **Edit finished file** starts from the flattened movie, including any text and sound already baked in.

In **Media**, select **Check video tools** to test the computer running Fieldwork. It makes a temporary half-second test clip, checks the encoder and reader, looks for Whisper and its model, and tries a Blender project, a Bloodshot render and a ZIP. It deletes the test files afterward. The check uses no project footage and makes no model or provider requests.

Video editing needs FFmpeg with libx264, AAC and FFprobe on that computer. On Mac with Homebrew, run `brew install ffmpeg` and restart Fieldwork. If that check fails, fix it first and select **Check again**. Blender, Bloodshot and Whisper are optional.

For a product video, open **Store → Products**, choose the product, variant and photos, then select **Edit product video**. If you want the price in the last shot, enable that option first. The product link and details travel with the project. Prices are a snapshot. Check the selected variant, price, terms and destination before posting.

Try an eight-second product demo. Open with the product in use, show a detail that answers a buying question, then hold on the product and the next step. In **Text**, add a short headline or offer. A title lasts for one clip. Split the clip to change when it appears. Use the safe-area guide to keep important words away from the edges.

### Cut, frame and mix

- Drag clips to reorder them. Drag the ends to trim, or enter the source times in **Clip**. Source out is the first frame you leave out. A long recording starts with its first ten minutes. To reach later footage, set the out point first and then the in point.
- **Fit** keeps the whole image. **Fill** covers the frame. Drag a filled picture in the preview to move the crop. Choose the canvas size before checking titles and faces.
- Importing audio adds a soundtrack. Under **Clip**, pick a separate voiceover for the selected shot, set its start within the recording and adjust the clip and soundtrack levels. If the same recording is on both tracks, clear it from one.
- Choose **Find scenes and pauses** for a video. Inspect the proposed scene cuts or listen to the shortened silences, especially at breaths and sentence boundaries. **Keep edit** applies the proposal. **Discard** returns to your previous cut.
- If the preview stutters or a camera file plays only sound, select **Use playback copy**. Fieldwork prepares a smaller file for this range on the host. Splits within that range share the copy. **Play original** switches back. Exports always use the original.

Space or K plays and pauses. S splits at the playhead. The left and right arrows move one frame, or one second with Shift. Home and End jump to the ends. Delete removes the selected clip. Use Command-Z on Mac or Ctrl-Z elsewhere to undo, and add Shift to redo. These shortcuts leave text fields alone.

### Edit speech and subtitles

In **Captions**, type at the playhead, import a UTF-8 SRT or WebVTT file up to 1 MB, or choose **Transcribe**. Cue times must fit the cut and cannot overlap. Importing keeps the words and timing. Fieldwork uses the cut’s appearance in place of player styling and positioning. Review the replacement before choosing **Keep edit**. Pick a style and check the text against the picture. **Template** uses the host's caption template. Choose a built-in style if the template is missing.

For local transcription, install [whisper-cli](https://github.com/ggml-org/whisper.cpp) on the computer running Fieldwork. On Mac with Homebrew, run `brew install whisper-cpp`. Choose **Download Whisper** to fetch and verify the 148 MB multilingual base model, or set `FIELDWORK_WHISPER_MODEL` to the absolute path of a compatible local model before starting the host. You can still type or import subtitles without Whisper.

Transcribe one clip or the entire cut. Fieldwork uses its voiceover first, then the clip's own sound when there is no voiceover. Check names, figures and timing before keeping the proposal. **Split long subtitles** estimates the breaks within each cue. It leaves the picture, sound and outer time boundaries in place.

Use **Edit by transcript** to find a phrase and select lines. **Cut selected** removes those passages from the picture and sound. **Keep only** builds a shorter cut from the selection in spoken order. Listen across every join. Check that qualifications and offer conditions still make sense.

### Ask for a first cut

In **AI edit**, choose a goal, time limit, pacing and model. Describe the opening, what the viewer needs to see and which details to retain. For speech, transcribe first. For a long recording with several scenes, split it into shots first. Choose **Suggest cut** and compare the proposal with the original. A model can select existing shots and timed phrases. You decide whether to apply the result.

The selected provider receives the direction, project brief, clip names and notes, timing, text, captions and relevant post results. If you enable stills for a vision model, it also gets one middle frame per clip, up to 12 frames at 512 px each. That single frame can miss an action. Review the video yourself. Source video and audio stay on the Fieldwork host during this step.

**Time all clips locally** keeps the shot order, protects voiceovers and captioned sections, and adjusts timing without contacting a model. It can shorten speech in uncaptioned footage. Use **Whole shots** or add subtitles first if you need to preserve a line.

### Save and test versions

An unfinished edit can reopen on this device. Use **Save cut** to keep a new version on the host without rendering. **Make video** saves and renders. If the render fails, open the saved cut in **Videos** to try again. A cut can contain up to 100 clips, 1,000 captions and ten minutes of material.

**Versions** keeps the original and can make 9:16, 4:5, 1:1 and 16:9 copies. Check every crop. To test an opening, mute the first clip's own sound and choose up to three alternate images or videos long enough to cover it. Each keeps the original size, voiceover, titles, subtitles and music. Alternate openings and size changes are separate versions so you can compare one change at a time.

## Send a cut to another editor

In **Videos**, select a cut and choose **Export**. Confirm you have permission to use its media. **Create folder** writes to the computer running Fieldwork. The host folder includes the originals, so keep it private. If another person needs to edit, select the downloadable ZIP option first. Download **Editor.zip** from the export history and extract it before opening any project.

The ZIP contains the prepared shots, available sound and text layers, project files and available previews. Cuts with captions include `captions.srt` for editing and `captions.vtt` for web players. In **Videos → Download** you can also save each subtitle file separately. It leaves out the original uploads, campaign brief and rights notes. It can still contain voices, faces, text and clip names. Review the contents before sharing. If the recipient needs to change the underlying framing or grade the original footage, arrange access to the originals separately.

### Reopen a Fieldwork package

Open **Studio → Edit footage → Media → Open Editor.zip**, or drop a single Editor.zip into the timeline. Use the ZIP itself. Fieldwork reads the timeline and media inside it and ignores other editors’ projects, HTML and scripts. A successful import adds an independent, unapproved version and media to the active company. Your current board and previous cuts stay in place. Check usage rights again before exporting or posting.

Framing and clip sound levels are baked into the prepared media. Extra trim handles extend the picture only. Camera sound travels with each clip, voiceovers reconnect at their original offsets and the soundtrack stays separate. Text and subtitles remain editable. For captions that relied on a custom template on a different computer, choose a built-in style here or install the same trusted template on the host. Changes made later in other editors and the Bloodshot treatment are separate from this saved timeline.

The package and the data needed to reopen it must each fit within 2 GiB. A relayed connection can have a lower upload limit. For a smaller ZIP, omit the optional motion render and handles, or split a long edit into shorter versions.

### Send files through Drive or Dropbox

For an exported editing package, choose **Upload Editor.zip**. For a video, cover or subtitle file, choose **Upload to cloud** in **Videos**. Select the destination, choose **Review upload**, then check the account, name and size before **Upload file**. Each review is good for one upload for five minutes. Review again after changing the file.

Drive creates a new file in My Drive. Dropbox creates a file in the connected root and resolves name collisions with a suffix. Fieldwork leaves sharing settings alone. Check the file in the destination before sharing it with an editor. The ZIP includes the prepared media and editing files. Original camera files stay on the host.

### Open a project in another editor

| Editor                    | Open or import                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| DaVinci Resolve           | `sequence.otio` as a timeline. Import `captions.srt` for subtitles.                                                            |
| Premiere Pro              | `Premiere.xml` using Final Cut Pro 7 interchange, with `captions.srt` if present.                                              |
| Final Cut Pro             | `Final Cut.fcpxml`. Check connected captions after import.                                                                     |
| Blender                   | Enable Blender when exporting, then open `Fieldwork.blend` and press Home to frame the strips.                                 |
| HyperFrames               | Open the folder containing `index.html`. The ZIP uses the prepared clips and separate audio.                                   |
| Bloodshot                 | `bloodshot.json` for a clean cut or `bloodshot-vfx.json` for the chosen look.                                                  |
| CapCut or manual assembly | Leave extra trim handles off. Place `Plates` in numeric order, start each `Audio` file at zero, then add titles and subtitles. |

Keep the folder together. If prompted, relink from `Plates`, `Titles` and `Audio`. ZIP versions of XML projects use placeholder paths. Plates are silent and already framed. Titles are separate transparent PNGs. If you enabled trim handles, import the timeline to recover the in and out points. Check sync, typography and color against `Reference.mp4` when present. The host folder includes an EDL only when the source media can be represented accurately.

For a native Blender project, install Blender on the Fieldwork host or set `FIELDWORK_BLENDER` to its executable. The export also includes `Fieldwork.py` and instructions for building the project in Blender from a trusted copy of the folder. No running Blender session is required.

For the optional [Bloodshot v0.1.1](https://github.com/anomalyco/bloodshot/tree/ff7732d4d40683674059ffa9d87e336167136947) renderer, set `FIELDWORK_BLOODSHOT_DIR` to the directory containing the `project` and `project_render` executables. Restart Fieldwork after setting environment variables. The [source setup guide](https://github.com/JeshuaCastro/fieldwork-studio/blob/main/CONTRIBUTING.md#optional-bloodshot-renderer) includes an Apple silicon example. Run `fieldwork doctor --studio` to test the tools in a temporary folder.

Bloodshot motion rendering is experimental. Choose **Product push**, **Editorial film**, **Focus pull** or **Monochrome**. **Preview motion** plays the separate `Motion.mp4`. **Save motion version** keeps it as a new video awaiting review. If Blender or Bloodshot is unavailable, check the export warnings and use the prepared timeline files.

Bring back a finished movie with **Use a finished file**. Only confirm that the shots match if their timing still agrees with the original edit. If the editor changed the sequence, keep it as a separate video. The Studio timeline remains available.

## Make and post the video

Finished videos are in **Videos**. Install [FFmpeg and ffprobe](https://ffmpeg.org/download.html) on the computer that runs Fieldwork. Rendering uses the H.264 and AAC encoders.

- **Captions & audio** edits the current draft. Start from the storyboard lines or type captions and set their start and end times in seconds. Choose a background track from your library. Make the video again to apply changes. This keeps previously approved files intact.
- **Download** saves the video, matching subtitles when available, or a PNG cover. Scrub to a frame and use **Save cover to Media** to update the library thumbnail. Posts and approvals stay unchanged.
- **Export** [prepares a project for another editor](#send-a-cut-to-another-editor).
- **Bring in a finished video** adds a movie made anywhere else, so you can review, change, and post it here.
- **Approve** a video to post it. Fieldwork can [post it to TikTok, Instagram, Facebook or YouTube](#post-from-fieldwork), or create a paused ad in Meta Ads for you to switch on. You can also post it yourself and enter its link or ID.
- Tick several to approve, schedule or export them together. Choose when the first one goes out and how far apart the rest are. Today reminds you when it is time for a post you put up yourself.

Check the caption and destination for each cut. Fieldwork prefills approved copy when the reviewed file still matches. Changing a caption or URL can require a new sign-off on that cut. To compare several new posts, choose a live post on the same channel and describe what you want to test.

### Post from Fieldwork

Choose **Post or schedule** on an approved video, pick the channel, then **Connect to post from here**. From Today or Launches, **Post videos** opens the same form. Each company connects its own profiles. You use your own app or token, and Fieldwork walks you through making one:

- **TikTok** needs an app from [TikTok for Developers](https://developers.tiktok.com/apps/). Until TikTok has reviewed it, posts are visible only to you.
- **YouTube** needs a desktop client from [Google Cloud](https://console.cloud.google.com/apis/library/youtube.googleapis.com). While that app is in testing, you sign in again every 7 days, and YouTube can keep uploads private.
- **Instagram** needs a professional profile linked to a Facebook page, and a token from your Meta Business settings. Videos go out as reels.
- **Facebook** posts to a Page, not to a personal profile. It needs a token from your Meta Business settings that can create content on that Page. If Instagram is already connected with a token that has the Page permissions, choose **Use it for Facebook**. Videos go out as reels of 3 to 90 seconds.

With both connected, tick **Also post to Facebook** or **Also post to Instagram** to send one video to both. Each place gets its own post, so you can follow and compare them in Results.

You add each app once. For YouTube, choose or drop the client file you downloaded from Google. For TikTok, paste the key and secret together and Fieldwork fills in both. On a shared Fieldwork server, the operator can set `FIELDWORK_TIKTOK_CLIENT_KEY`, `FIELDWORK_TIKTOK_CLIENT_SECRET`, `FIELDWORK_GOOGLE_CLIENT_ID` and `FIELDWORK_GOOGLE_CLIENT_SECRET`, so people only sign in.

Choose who can see the post, then **Post now** or pick a time under **Later**. For a scheduled post, keep Fieldwork open and your computer awake. A post that is more than an hour late waits for you. If the connection drops while posting, Fieldwork asks you to check the profile before you try again, so the video doesn't go out twice.

Links in TikTok and Instagram captions can't be tapped. After posting, use **Copy tracked link for the bio** and put it in the profile. A profile with one link can credit sales to one post at a time. On YouTube, Fieldwork adds the link to the description. YouTube doesn't make links in Shorts descriptions tappable.

Views from connected profiles arrive every few hours while Fieldwork is open. Each day's number is the difference between two readings. Manage or disconnect a profile in **Results**.

## Get your client's approval

In **Videos**, select **Show the client** on a video, then copy the link and send it yourself. Your client needs no account. They can watch, leave notes at a moment in the video, and approve or ask for changes. Nothing else in your workspace is visible to them.

- An approval covers one exact video, caption, and link. If any of them changes, Fieldwork asks before you post without a new approval.
- Add newer videos to the same link. Your client sees what changed and can compare it with the one before.
- **Close the link** ends access at once, for people who already opened it too. Links also stop working after 14 days.
- People type their own name on the page, so treat it as what they told you rather than proof of who they are.
- Did they answer by email or on a call? Select **They told me** to write it down.

Your computer has to stay on for the link to work. A local link only opens for people who can reach the Fieldwork host. Keep pairing links private.

## Work with your Shopify store

Open **Store** and describe what you want in **Build a site**. Choose **New site** or an existing draft in the composer. You can start before connecting Shopify. Your site stays a local draft until you choose to send a page.

To connect your first store, choose **Connect Shopify** above the prompt. Paste a Shopify admin link or your permanent `.myshopify.com` address and choose **Continue**. Fieldwork uses only the store domain. Check the domain and choose whether to allow product drafts or order reporting. On a configured server, choose **Continue with Shopify** and approve access in your browser. Fieldwork opens the connected store under the selected company. Without a company, a verified connection creates one from the store name and currency.

With a store connected, **Store chat** lets you ask about products or marketing. After you send a message, the conversation opens over the dashboard. Minimize it and choose **Resume store chat** to return. The shortcuts under the composer switch between **Launches**, **Products**, **Sites**. **Edit Shopify page** copies a page into a local draft. For a site you started before connecting, use **Link store** in the draft to select a connected store from the same company.

Before your first launch, **Launches** lets you choose a product, its variant and reference photos, then make UGC or build a page. For an empty catalog, choose **Add product**.

**Launches** follows each product you are testing from its page to its sales, over the last 28 complete days. It joins landing pages, Studio projects and posts that lead to the same product, and suggests one next step. It holds off judging a page until about 100 visits. After that, visits without orders point to the page, and many views with few visits point to the opening. Open **Compare posts** to see which video sold. A dash means that data is unavailable or incomplete. Orders count when someone bought within a day of a tagged visit, so these are not total store revenue.

### Test a product

1. In **Build a site**, choose the product to feature and describe the page, or choose **Build a page** on a product. Refine it in chat.
2. Choose **Send to Shopify**, review it, then **Publish page**. To take it down, open **Edit** on that page and choose **Hide from customers**.
3. Choose **Make UGC**. Pick a photo, someone from your cast and the opening lines to compare. Your cast shows characters and actors with an approved picture. Choose **New** to add someone without leaving. If the model takes only one picture, choose another model to use them. Every video is the same apart from its first line. Check that each line is true of your product. You approve the cost in Studio before anything generates. For full control, choose **Open in Studio**. [UGC](#make-ugc) opens with the product picked and a prompt written.
4. To show a video on the product page, open it in Studio and choose [Put on store page](#put-your-videos-on-a-store-page).
5. Keep the videos you like, approve them in **Videos** and choose **Post or schedule**. [Connect a profile](#post-from-fieldwork) to post from Fieldwork, or post the video yourself and add its link.
6. In **Launches**, choose **Allow sales** so Fieldwork can read your store's visits and orders. **Refresh results** brings in the latest numbers. The launch then says whether to wait, try new openings, improve the page or make more like the winner.

### Set up Shopify sign-in for a Fieldwork server

The operator registers a standalone app in the [Shopify Dev Dashboard](https://dev.shopify.com/dashboard) and follows the [authorization code flow](https://shopify.dev/docs/apps/build/authentication-authorization/authenticate-standalone-apps). Set `FIELDWORK_SHOPIFY_CLIENT_ID` and `FIELDWORK_SHOPIFY_CLIENT_SECRET` on the trusted server only. Never include a shared app secret in a desktop bundle. Set `FIELDWORK_SHOPIFY_REDIRECT_URI` to a registered HTTPS URL ending in `/shopify/callback`. Forward only `/shopify/start` and `/shopify/callback` to the server’s loopback listener on port 48179, or set `FIELDWORK_SHOPIFY_CALLBACK_PORT`. Preserve query strings and cookies and disable query logging. For isolated local development the default callback is `http://127.0.0.1:48179/shopify/callback` if permitted by your app registration. Each server accepts one sign-in at a time for five minutes. Tokens are stored in the server’s secret store. Fieldwork renews expiring access on demand.

For a store in your own Shopify organization, choose **Your Shopify app**. If you already installed your app, enter its credentials. Otherwise, expand **Set up an app or change permissions**. Create an app in the [Dev Dashboard](https://dev.shopify.com/dashboard), select any optional features in Fieldwork and choose **Copy scopes**. Paste into the app version, release it and install it on your store. Enter the client ID and secret from its Settings directly into Fieldwork. Fieldwork uses [Shopify client credentials](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant) and saves the credentials after verifying the store. Existing custom apps can also use **Admin API token**. To change permissions later, choose **Access** beside the store in **Connections**. If you use your own app, copy the list, release it as a new version in Shopify, approve the update and choose **I’ve updated it**. You don’t enter the client ID and secret again.

The app needs `read_products` to show products. Add `read_online_store_pages` and `write_online_store_pages` to copy and send pages, `read_orders` and `read_reports` to see visits and sales, and `write_files` to put Studio pictures and videos on pages. **Copy scopes** gives you the list for what you tick. If Shopify shows what a product costs you, Fieldwork uses it only to work out what a sale leaves. It never appears on a page or in an agent's chat.

### Bring in a supplier product

Open **Store → Products → Add product**. Grant `write_products` if you want to create unpublished Shopify products. In **Quick entry**, type a product title to start an image or video in Studio. You can add photos there. With read-only product access, choose **Add in Shopify** to create the product in admin, then **Refresh catalog** in Fieldwork.

1. Choose **CJdropshipping**. Get a key from the [API section of your CJ account](https://www.cjdropshipping.com/my.html#/authorize/API) and enter it here. Fieldwork keeps the returned token in secret storage for this store. To remove it, use **Disconnect CJ**. Reconnect when the token expires.
2. Paste a CJ product link in Store search, or enter the link, ID or SKU in **Add product**. Select a variant. **Make a video** and **Make an image** open an editable prompt with the variant photo when available. These actions leave Shopify untouched.
3. For a quote on one unit, confirm the warehouse and destination country codes and choose **Check shipping**. The initial route is China to the US. Fieldwork remembers the last route for this store. Changing the route or variant clears the quote. CJ quotes in USD. For other shop currencies, convert costs yourself before comparing them with the selling price.
4. Enter a selling price and choose **Review draft**. **Create Shopify draft** checks for the SKU first. A single match opens the existing product. Otherwise it creates one unpublished product with the selected SKU, price, title and supported image. Check stock and [connect fulfillment in CJ](https://www.cjdropshipping.com/blogs/cj-news/How-to-Connect-Shopify-Store-to-CJdropshipping) before publishing. Fieldwork does not synchronize inventory, place supplier orders or activate fulfillment.

For another supplier, use **Quick entry**. Paste one tab-separated spreadsheet row with SKU, title, selling price and optionally unit cost and shipping. Use the store currency without currency symbols. Review the fields before creating a draft. The cost estimate excludes payment fees, ads, taxes and returns. You can enter payment fees under **What one sale leaves**.

In a company project chat, ask the agent to find a CJ product and prepare a specific variant for review. For example, “Look up this CJ link and prepare the blue variant for my store.” The agent uses `studio_store_read` and `studio_store_edit`. Only one suggestion waits per store. Open **Review product** or **Dismiss suggestion** to clear it. You control pricing and Shopify writes.

### Create from Printful

Choose **Store → Printful** and select or create a brand. In the [Printful developer portal](https://developers.printful.com/docs/), create a private token with `sync_products/read`. Choose **Connected store** for synced listings or **Manual / API** for products managed directly in Printful. Supply the store ID for an account-level token.

Choose the exact variant and mockup. Check that a general product cover matches the selected color and style before using it. **Edit product video** starts a cut with the photo. Add a product link and display the listed price only after verifying both. **Make video**, **Make image** and **Plan hooks** prepare a Studio draft. You decide when to run it. Fieldwork reads the catalog and mockups and leaves orders, prices and inventory alone.

### Create from your catalog

Choose a product, pick its pictures, then:

- **Make UGC** sets up several videos with different opening lines.
- **Make a video** or **Make an image**, under **More ways to create**, puts the pictures and a first prompt in Studio, after anything you were already writing.
- **Plan openings with an agent** drafts a request for several different openings built from what the product page says. You send it to an agent when you are ready.
- **Build a page** lays out a page from the product's own words, photos and price. Questions such as delivery time stay open for you to answer. Until you do, customers do not see them.
- **Copy link** adds the place you will post to, so your store's analytics can tell where a visit came from.

Use **Select section** to point to the part you want to change. Add an instruction in chat and send it. Move the panel to either side, minimize it to see the whole page, or dock it next to the preview. **Edit** opens the manual controls. Undo covers changes by either of you. Only you can send the page.

**Send to Shopify** first shows what will be sent. A new page arrives hidden until you choose **Publish page** or publish it in Shopify. If customers can already see the page, you confirm that change separately. Prices on a sent page are text, so send it again when they change.

To use the whole design, choose **Download**, then **Shopify theme**, and upload the ZIP under Themes in Shopify. It is added unpublished, so preview it and try a test order before you publish. **Web pages** gives you plain files for any host, with buttons that lead to your store.

### Build around a product page

For a store with its own theme, open a product in **Preview page** and choose **Edit → Product**. Each product has its own buying details. Check the opening line and up to three benefits against the catalog. Keep the live price, variant choices and add button together. Use a review only with permission and add the public attribution. The quote stays hidden until both fields have text.

Replace the suggested buyer question with the concern customers actually raise. Give a specific answer and choose the number of a product photo that demonstrates it. The first photo is 1. Use 0 for a text-only answer. The question stays out of the storefront until answered. Use the additional question for a verified detail such as returns or delivery.

Under **Product videos**, choose **Add videos** for approved clips or **Make UGC** to start a new creative brief. The shot suggestion is for the editor only. Videos appear just under the buying controls. Preview the phone layout and try the options and cart. Switch products and check that the words, images and demos still match. Changes stay in your draft until you send the theme to Shopify.

### Put your videos on a store page

Open a take or a finished video in Studio and choose **Put on store page**, then the page. Tick several takes to add them together. They go on your draft in a row under the product, and customers see them after you send the page. Shopify prepares each video first, which takes a minute or two.

The first time, Fieldwork asks you to confirm that you may use the video and to let it add files to your store. In the page's **Edit** panel you can add more videos, change their order and the words under them, or remove them. Videos made with AI say so there unless you change it. Removing a video from the page leaves the file in Shopify under **Content → Files**.

Videos must be MP4 or MOV and at most 100 MB. Look at the page in Shopify before you publish it, because your theme decides how much of a page's own design it keeps.

### Use a page in a campaign

In the site editor, select **Studio → Make creative**. Edit the brief taken from the page, choose a product photo if available, and check the destination. A published product link is filled in when available. Paste a different live store link for a campaign landing page, or leave it empty for a draft. **Make an image** or **Make a video** opens the Studio composer for review.

Projects with a store link appear in **Store → Launches**. After posting, use the project's **Results** to connect the post and sync available metrics. Return to the project to create another version.

Use **Studio → Try Studio artwork** to test a project image in a section. **Use on page** adds the picture to your store's files and puts it on your draft. Confirm that you may use the picture, and allow Fieldwork to add files the first time. Customers see it after you send the page. You can also download the web pages, or a theme for a home or product page, with the image in the ZIP.

## Change finished videos

To change words in videos you have already made, open one, then select **Change words**. Preview it first: Fieldwork lists what changes, what stays approved, and where the old words might still be said or shown.

- **New version** replaces the video in your list. The original and anything already posted stay as they were.
- **Another market or size** makes a copy and keeps both. Use **Name and market** to group videos, so a change can reach one market at a time.
- Words that are part of an imported movie cannot be edited. Cover its ending with a new card, or ask for the project it was made in.

These changes are made on your computer and use no credits.

## See what worked

Record where you posted a video in **Videos**, then open **Results**. Connect Meta Ads and Shopify or add CSV exports. Use **Verify against account totals** to check each ad ID, spend, platform purchases and eligible tagged store orders side by side. Checks are temporary. Never add platform purchases and tagged orders together.

Once numbers arrive, they also stand on the clip that was posted. Choose **New lines** there, or **Make more like this one** in **Results**, to make more from the same recipe.

Choose a different chart to explore the evidence. **Change goal** explicitly starts another goal period. **Days live together** compares the dates both posts ran. When the posts never overlapped, **Match launch days** compares them at the same age as context only. Views alone can describe delivery but cannot establish a winner. Different delivery dates, placements or audiences can explain an observed gap. A directional result is a suggestion for a test.

After **Compare**, an eligible result lets you **Draft a new opening**. This saves your current draft before loading the control and pinning the other shots. If the evidence is weak, wait for more complete days. Automatic checks need the Fieldwork server running. **Today** takes you to due work and results.

For a live post with a verified opening, confirm the hypothesis before **Draft new lines**. Fieldwork saves the current storyboard in Videos, restores the posted cut and locks the remaining shots. The test uses the original post’s offer and link while the project keeps its current brief. The new version carries the original post and hypothesis into scheduling. Look in Today for the comparison seven days after publishing. Use **End test and unlock** to work freely again. When organic reach has no recorded visits, check the tracked link on the profile before changing the opening.

### Bring TikTok Ads and Google Ads results back to a video

1. Approve the cut. In **Videos → Post or schedule**, choose **TikTok Ads** or **Google Ads**. Enter the advertiser or customer ID and destination link. Finish publishing in the ad account. Fieldwork prepares a manual handoff and never starts a paid campaign here.
2. Export one row per ad per day from [TikTok Ads Manager](https://ads.tiktok.com/resources/help/article/create-manage-reports) or [Google Ads](https://support.google.com/google-ads/answer/7489070?hl=en). Use the brand’s currency and time zone throughout. Include the original ad ID, day, spend and impressions. Keep IDs as text to preserve long numbers. Remove placement and audience breakdowns.
3. In **Results → Ad reports**, pick the source and **Choose report**. **Sample CSV** shows the expected headings. Set the decimal separator and day order if needed. Choose **Check** to preview the account, dates, affected rows and unmatched IDs.
4. If the exact approved video went live, use **Match video** and set its actual **First day live**. Check again and choose **Link and import**. Leave uncertain matches unlinked. Reimporting the same network, account, ad and day replaces that daily row. Only linked ads count toward video comparisons.

For **TikTok Ads**, include destination clicks, two-second video views, website purchases and purchase value. For **Google Ads**, clicks are reported separately from outbound clicks. Use the purchase-only checkbox only if you filtered both Conversions and conversion value to purchases. Otherwise general conversions stay out of purchase metrics. Keep fractional credits. A missing measurement stays unknown. Compare the same attribution window across ads and keep platform purchases separate from store orders.

## Make your own graphics

The look of captions is a template too, named `captions`. Delete its folder to keep captions out of the picture.

Ask your agent for a new graphic template, or copy a folder in `~/.fieldwork/userdata/studio/components`. A template can read only its own folder and has no network access.
