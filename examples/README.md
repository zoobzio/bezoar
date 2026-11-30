# Examples

| Example                  | Directory           | Description                                                          |
| ------------------------ | ------------------- | -------------------------------------------------------------------- |
| [`network`](./network)   | `examples/network`  | The stations and the routes of the company, built as a preset        |
| [`database`](./database) | `examples/database` | The database of a fictional night-train company, built on the preset |
| [`nuxt`](./nuxt)         | `examples/nuxt`     | Its booking desk: the app that imports the build and serves it       |

The three are one example: `network` is a spec several databases could
share, `database` is what a data team would own, built on it, and `nuxt` is
the app that reads it. The app never reads a SQL file; it imports the
build.
