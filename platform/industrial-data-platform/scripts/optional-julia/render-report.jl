#!/usr/bin/env julia
# Original data-only reporting integration. Does not execute model, ledger or control operations.
using CairoMakie
using JSON
using SHA

function require_keys(value, required)
    value isa AbstractDict || error("Expected a JSON object")
    Set(keys(value)) == Set(required) || error("Unexpected or missing report fields")
end

function bounded_text(value, maximum=256)
    value isa String && 1 <= length(value) <= maximum && !occursin(r"[\x00-\x1f\x7f]", value) || error("Invalid bounded report text")
    return value
end

function source_ids(value)
    value isa AbstractVector && 1 <= length(value) <= 1000 || error("Invalid source identity array")
    for id in value
        id isa String && occursin(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$", id) || error("Invalid source identity")
    end
    length(Set(value)) == length(value) || error("Duplicate source identities")
    return value
end

function render_report(input_path, expected_sha256, output_path)
    VERSION == v"1.13.2" || error("The optional renderer is qualified only for the declared Julia 1.13.2 environment")
    occursin(r"^[a-f0-9]{64}$", expected_sha256) || error("Expected a SHA-256 digest from prepare-report.ts")
    isfile(input_path) && filesize(input_path) <= 512 * 1024 || error("Missing or oversized report")
    bytes = read(input_path)
    length(bytes) <= 512 * 1024 || error("Oversized report")
    bytes2hex(sha256(bytes)) == expected_sha256 || error("Report bytes differ from the expected prepared export")
    ispath(output_path) && error("Refusing to overwrite an existing report")
    lowercase(splitext(output_path)[2]) in [".svg", ".pdf", ".png"] || error("Output must be SVG, PDF or PNG")
    report = JSON.parse(String(bytes))
    require_keys(report, ["contract", "tenantId", "jobId", "outputDigest", "transformationId", "title", "panels", "sourceObservationIds", "standing", "authoritative", "sourceLinkage", "measurementSupportEstablished", "notes", "reportDigest"])
    report["contract"] == "orphic.analytical-report.v1" || error("Unsupported report contract")
    report["standing"] == "UNADMITTED" && report["authoritative"] === false || error("Invalid report authority")
    report["sourceLinkage"] == "DECLARED_REFERENCES" && report["measurementSupportEstablished"] === false || error("Unsupported measurement-standing claim")
    report["tenantId"] isa String && occursin(r"^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$", report["tenantId"]) || error("Invalid tenant binding")
    for name in ["jobId", "transformationId"]
        report[name] isa String && occursin(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$", report[name]) || error("Invalid identity binding")
    end
    for name in ["outputDigest", "reportDigest"]
        report[name] isa String && occursin(r"^[a-f0-9]{64}$", report[name]) || error("Invalid digest binding")
    end
    bounded_text(report["title"])
    all_sources = source_ids(report["sourceObservationIds"])
    report["notes"] isa AbstractVector && 1 <= length(report["notes"]) <= 16 || error("Invalid report notes")
    foreach(bounded_text, report["notes"])
    panels = report["panels"]
    panels isa AbstractVector && 1 <= length(panels) <= 8 || error("Invalid panel bound")
    CairoMakie.activate!(type="svg", visible=false)
    height = 180 + sum(100 + 28 * min(length(panel["points"]), 512) for panel in panels)
    fig = Figure(size=(1200, min(height, 18000)), fontsize=14)
    Label(fig[1, 1], report["title"]; tellwidth=false, fontsize=20)
    Label(fig[2, 1], "UNADMITTED · declared source references · measurement support not established"; tellwidth=false, color=:firebrick)
    for (index, panel) in enumerate(panels)
        require_keys(panel, ["title", "unit", "points"])
        bounded_text(panel["title"]); bounded_text(panel["unit"])
        points = panel["points"]
        points isa AbstractVector && 1 <= length(points) <= 512 || error("Invalid point bound")
        axis = Axis(fig[index + 2, 1]; title=panel["title"], xlabel=panel["unit"], yticks=(collect(1:length(points)), [point["label"] for point in points]))
        axis.yreversed = true
        missing = String[]
        for (position, point) in enumerate(points)
            require_keys(point, ["id", "label", "lower", "upper", "sourceObservationIds"])
            bounded_text(point["id"]); bounded_text(point["label"])
            all(id -> id in all_sources, source_ids(point["sourceObservationIds"])) || error("Plot source lineage escapes its report")
            lower, upper = point["lower"], point["upper"]
            if lower === nothing && upper === nothing
                push!(missing, point["id"])
                continue # No zero fill, line segment, confidence marker or interpolated value.
            end
            lower isa Real && upper isa Real && !(lower isa Bool) && !(upper isa Bool) && isfinite(lower) && isfinite(upper) && lower <= upper || error("Invalid finite interval")
            lines!(axis, [lower, upper], [position, position]; color=:steelblue, linewidth=3)
            scatter!(axis, lower == upper ? [lower] : [lower, upper], lower == upper ? [position] : [position, position]; color=:steelblue, markersize=7)
        end
        !isempty(missing) && (axis.subtitle = "Unavailable: " * join(missing, ", "))
        ylims!(axis, 0.5, length(points) + 0.5)
    end
    Label(fig[length(panels) + 3, 1], "Tenant: $(report["tenantId"]) · Job: $(report["jobId"])\nResult SHA-256: $(report["outputDigest"])\nMissing rows have no plotted value. Segments are declared bounds, not necessarily confidence intervals."; tellwidth=false, fontsize=10)
    save(output_path, fig)
    println("Wrote non-authoritative report: ", output_path)
end

length(ARGS) == 3 || error("Usage: render-report.jl PREPARED_REPORT.json EXPECTED_FILE_SHA256 OUTPUT.svg|pdf|png")
render_report(ARGS...)
