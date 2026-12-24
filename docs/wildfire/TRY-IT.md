# Try Wildfire Watch yourself

All of it, for you alone: no server, no login, nothing to pay. You see what the people
you invite will see once it is on a server.

> **Reading this inside the codespace?** The site is being prepared right now. The panel
> at the bottom shows how far it is. When it says **Open** and an address, a new tab
> should open by itself. If none does, hold Ctrl (Cmd on a Mac) and click on that address.

## 1. Open it

**In the browser.** Open
[this link](https://codespaces.new/shoqlo/gods-eye-view/tree/main-ggnztk?quickstart=1),
sign in to GitHub and press the green button. GitHub lends you a small computer and starts
the site on it. That takes a few minutes the first time. Only your GitHub account can open
the address it gives you.

**On your own computer**, with [Git](https://git-scm.com) and
[Node 24](https://nodejs.org):

```bash
git clone --branch main-ggnztk https://github.com/shoqlo/gods-eye-view wildfire-watch
cd wildfire-watch
node deploy/try.mjs
```

It opens in your browser after a few minutes, and after half a minute the next time.
Ctrl+C stops it.

## 2. Ten minutes, seven stops

1. **The world.** The page opens with every place where satellites saw fire in the last
   day or so, the most powerful first. Expect thousands. Most are farm and savanna
   burning, not disasters: satellites see heat, not danger.
2. **Growing now.** New fires, fires that came back, and fires clearly stronger than a day
   earlier. A percentage always comes with the range it could really be.
3. **One country.** Press **Live fires worldwide** again, open **Refine the list** and
   choose Australia. Open the first fire: its past week, the weather over it, and in New
   South Wales what the fire service says.
4. **View from space**, inside that fire. The last three hours from a weather satellite,
   where one covers the area, and then a detailed picture with every detection as a dot.
5. **Watch live.** Only the fires with a public camera in reach. There are few. Open one
   and click on a picture to fill the screen. Its age stands underneath.
6. **Near a place.** Type `Santa Clarita` and open **Live cameras near …**: these are the
   mountain lookouts that California uses to find smoke, with the time printed in the
   picture. No other place has cameras like these. Then type the place where you live.
7. **Open on the 3D map**, inside any fire. The globe, with fires, cameras and wind.
   **Back to the list of fires worldwide** brings you back.

**For researchers**, at the top of the page, holds the columns, the method and the daily
tables.

## 3. How live is it?

Measured on 24 December 2026.

| What | How old | A new one |
| --- | --- | --- |
| Fires seen by satellites | The newest 2.6 hours. Half of all fires were last seen within 9 hours, nine in ten within a day | Each satellite looks twice a day, in the afternoon and at night |
| Mountain lookouts (California) | Under a minute | Every 15 to 40 seconds |
| Road cameras | New South Wales under 15 seconds; California, Texas and Washington 1 to 3 minutes; British Columbia 4 to 14 | The same |
| Weather satellite loop | 40 to 80 minutes | One picture every ten minutes |
| Fire weather | A forecast for every hour | Four times a day |

So the cameras are live, and the list of fires is not: it runs some hours behind. The
cameras send pictures, not video. And 28 of 5,347 fires had one in reach, about one in
two hundred, because almost nobody puts public cameras where most of the world burns.

## 4. How accurate is it?

Do not take our word for it. Three ways to check:

- **The satellites.** Find the same place on [NASA's own fire map](https://firms.modaps.eosdis.nasa.gov/map/).
  The dots should be the same: that is where they come from.
- **The cameras.** Many print the date and time into the picture. Compare it with the age
  the page gives.
- **The ground.** Hold the page against a fire service, for instance
  [Fires Near Me](https://www.rfs.nsw.gov.au/fire-information/fires-near-me) in New South
  Wales. `node scripts/wildfire/validate-official.mjs` does that and prints it.

We did the last one, for one evening. Of 10 bush and grass fires on the official list,
satellites had seen 3 during the week: both that crews were still controlling, and one of
the eight that were under control. The other way round, 4 of the 8 fires that satellites
showed there were on the official list. The strongest one was not.

What came out of the other tests, good and bad, is in `VALIDATION.md`. The short version:
where the page says growing or easing, a second satellite agrees 7 times in 10, and
guessing gives 5. It does not say what a fire will do next.

## 5. With the login, as other people will see it

Press Ctrl+C where it runs, and start it with

```bash
node deploy/try.mjs --login
```

The first link lets you choose your password. Under **People** you invite somebody: open
their link in a private window, and you are that person.

## 6. When you are done

Close the tabs. A codespace stops by itself within an hour when nobody uses the site, and
[opening it again](https://github.com/codespaces) takes a minute or two. GitHub gives every
personal account 60 free hours a month on a computer of this size; after that it waits for
the next month. You can delete the codespace on the same page.
