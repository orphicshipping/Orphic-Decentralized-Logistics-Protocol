# Frozen regression and rejected image build

The broad b50ae22 source suite passed1347of1349 tests with zero failures; two Docker gates remained disabled and require actual execution. The later cf56385 container build failed because API validation imported a worker-only native launcher. No complete image lock was published. The following pure API/runtime split addresses that defect; no historical result is relabelled as a later-source pass.

The VFS recovery record removes only one new failed COPY cache ID after checking it was not in the95-entry baseline, shared or in use. It reclaimed about1.15GiB physically; warm dependencies, baseline cache, images and all73existing volumes were retained.
