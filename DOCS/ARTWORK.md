# Houston asset submodule setup

Houston keeps its virtual-pedal artwork in the `artemis-ui-assets` Git
submodule at `ui/src/assets/artemis-ui-assets`. The submodule reference is part
of the Houston repository, but Git does not automatically download its files in
an existing checkout.

## Update an existing Artemis checkout

From the Artemis repository root, initialise Houston and every nested
submodule:

```sh
git submodule update --init src/houston
git -C src/houston submodule update --init --recursive
```

If Houston is already initialised, the second command is sufficient. Verify the
artwork checkout with:

```sh
git -C src/houston submodule status ui/src/assets/artemis-ui-assets
```

The output should begin with a commit hash rather than `-`. Houston currently
expects the asset repository at:

```text
https://github.com/Trinity-Labs-Engineering/artemis-ui-assets-community.git
```

## Clone a fresh copy

For the complete Artemis OS checkout, run `./scripts/bootstrap.sh` from the
parent repository. For a standalone Houston checkout, use
`git submodule update --init --recursive` from the Houston root.

## Pull a newer artwork revision

First update the asset checkout from its configured branch:

```sh
git -C src/houston submodule update --remote ui/src/assets/artemis-ui-assets
```

Then review the new artwork, build Houston, and commit the updated submodule
pointer from inside Houston:

```sh
cd src/houston
git add ui/src/assets/artemis-ui-assets
git commit -m "Update Artemis UI assets"
```

Other checkouts receive that exact reviewed revision through the normal
`git submodule update --init --recursive` command. Do not commit generated
copies of the artwork outside the submodule.

## Build behaviour

Houston uses the submodule's flattened 168 px PNG exports for pedal drawers,
slots, drag previews, and compact signal views. Focus mode loads the editable
SVG assembly so its documented control groups can reflect live parameter and
expression-pedal values. If the submodule is missing, the UI build will fail at
the asset imports; initialise it with the commands above before running the
Houston build.
