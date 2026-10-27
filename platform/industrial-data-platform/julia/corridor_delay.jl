using Interpolations
using JSON
using Random
using SHA
using Statistics

const CONTRACT_ID = "projection.corridor-delay.julia"
const CONTRACT_VERSION = "projection.corridor-delay.julia.v1"

function require_dict(value, message)
    value isa AbstractDict || throw(ArgumentError(message))
    value
end

function require_string(value, message)
    value isa AbstractString && !isempty(value) || throw(ArgumentError(message))
    String(value)
end

function require_number(value, message)
    value isa Real && !(value isa Bool) && isfinite(value) || throw(ArgumentError(message))
    Float64(value)
end

function require_integer(value, message)
    value isa Integer && !(value isa Bool) || throw(ArgumentError(message))
    Int(value)
end

function project_corridor_delay(request::AbstractDict; request_digest::Union{Nothing,String}=nothing)
    projection_id = require_string(get(request, "id", nothing), "The projection needs an ID.")
    corridor = require_string(get(request, "corridor", nothing), "The projection needs a corridor.")
    frame = require_string(get(request, "frame", nothing), "The projection needs a linear-reference frame.")
    startswith(frame, "LINEAR-REFERENCE:") || throw(ArgumentError("The corridor frame must be a declared linear reference."))

    raw_source_ids = get(request, "sourceIds", nothing)
    raw_source_ids isa AbstractVector && !isempty(raw_source_ids) || throw(ArgumentError("The projection needs source observation IDs."))
    source_ids = [require_string(value, "Source observation IDs must be non-empty strings.") for value in raw_source_ids]
    length(unique(source_ids)) == length(source_ids) || throw(ArgumentError("Source observation IDs must be unique."))

    raw_observations = get(request, "observations", nothing)
    raw_observations isa AbstractVector && length(raw_observations) >= 2 || throw(ArgumentError("At least two corridor observations are required."))
    observations = map(raw_observations) do raw
        observation = require_dict(raw, "Corridor observations must be objects.")
        source_id = require_string(get(observation, "sourceId", nothing), "Each observation needs a source ID.")
        source_id in source_ids || throw(ArgumentError("Every corridor observation must cite declared source lineage."))
        position = require_number(get(observation, "position", nothing), "Observation positions must be finite numbers.")
        raw_utilization = get(observation, "utilization", nothing)
        utilization = raw_utilization === nothing ? nothing : require_number(raw_utilization, "Utilization must be finite or explicitly missing.")
        utilization === nothing || utilization >= 0 || throw(ArgumentError("Utilization cannot be negative."))
        raw_uncertainty = get(observation, "uncertainty", nothing)
        if utilization !== nothing && raw_uncertainty === nothing
            throw(ArgumentError("Observed utilization needs explicit uncertainty; unknown uncertainty cannot be substituted with zero."))
        end
        uncertainty = raw_uncertainty === nothing ? nothing : require_number(raw_uncertainty, "Uncertainty must be finite.")
        uncertainty === nothing || uncertainty >= 0 || throw(ArgumentError("Uncertainty cannot be negative."))
        (sourceId=source_id, position=position, utilization=utilization, uncertainty=uncertainty)
    end

    represented_sources = Set(observation.sourceId for observation in observations)
    represented_sources == Set(source_ids) || throw(ArgumentError("Every declared source ID must have a corridor observation."))
    present = sort(filter(observation -> observation.utilization !== nothing, observations); by=observation -> observation.position)
    length(present) >= 2 || throw(ArgumentError("At least two observed utilization values are needed for interpolation."))
    positions = [observation.position for observation in present]
    length(unique(positions)) == length(positions) || throw(ArgumentError("Observed corridor positions must be unique."))

    raw_targets = get(request, "targets", nothing)
    raw_targets isa AbstractVector && !isempty(raw_targets) || throw(ArgumentError("The projection needs target positions."))
    targets = [require_number(value, "Target positions must be finite numbers.") for value in raw_targets]
    length(unique(targets)) == length(targets) || throw(ArgumentError("Target positions must be unique."))

    parameters = require_dict(get(request, "parameters", nothing), "The projection needs model parameters.")
    threshold = require_number(get(parameters, "threshold", nothing), "The congestion threshold must be finite.")
    feedback = require_number(get(parameters, "feedback", nothing), "The feedback coefficient must be finite.")
    exponent = require_number(get(parameters, "exponent", nothing), "The nonlinear exponent must be finite.")
    base_delay = require_number(get(parameters, "baseDelayHours", nothing), "Base delay must be finite.")
    ensemble_size = require_integer(get(parameters, "ensembleSize", nothing), "Ensemble size must be an integer.")
    random_seed = require_integer(get(parameters, "randomSeed", nothing), "The random seed must be an integer.")
    threshold > 0 || throw(ArgumentError("The congestion threshold must be positive."))
    feedback >= 0 || throw(ArgumentError("The feedback coefficient cannot be negative."))
    exponent >= 1 || throw(ArgumentError("The nonlinear exponent must be at least one."))
    base_delay >= 0 || throw(ArgumentError("Base delay cannot be negative."))
    10 <= ensemble_size <= 100_000 || throw(ArgumentError("Ensemble size must be between 10 and 100000."))

    utilization_interpolation = interpolate((positions,), [Float64(observation.utilization) for observation in present], Gridded(Linear()))
    uncertainty_interpolation = interpolate((positions,), [Float64(observation.uncertainty) for observation in present], Gridded(Linear()))
    rng = MersenneTwister(random_seed)
    minimum_position = first(positions)
    maximum_position = last(positions)
    results = Vector{Dict{String,Any}}()
    observed_targets = Float64[]
    missing_targets = Float64[]

    for target in targets
        if target < minimum_position || target > maximum_position
            push!(missing_targets, target)
            push!(results, Dict(
                "position" => target,
                "status" => "missing",
                "reason" => "outside-observed-support",
                "meanUtilization" => nothing,
                "delayMeanHours" => nothing,
                "delayP10Hours" => nothing,
                "delayP90Hours" => nothing,
            ))
            continue
        end

        mean_utilization = utilization_interpolation(target)
        uncertainty = max(uncertainty_interpolation(target), 0.0)
        delays = Vector{Float64}(undef, ensemble_size)
        for index in eachindex(delays)
            sampled_utilization = clamp(mean_utilization + randn(rng) * uncertainty, 0.0, 2.0)
            overload = max(sampled_utilization / threshold - 1.0, 0.0)
            delays[index] = base_delay * (1.0 + feedback * overload^exponent)
        end
        push!(observed_targets, target)
        push!(results, Dict(
            "position" => target,
            "status" => "projected",
            "reason" => nothing,
            "meanUtilization" => round(mean_utilization; digits=6),
            "delayMeanHours" => round(mean(delays); digits=6),
            "delayP10Hours" => round(quantile(delays, 0.10); digits=6),
            "delayP90Hours" => round(quantile(delays, 0.90); digits=6),
        ))
    end

    missing_source_ids = [observation.sourceId for observation in observations if observation.utilization === nothing]
    partial = !isempty(missing_source_ids) || !isempty(missing_targets)
    projected_delays = [result["delayP90Hours"] for result in results if result["status"] == "projected"]
    isempty(projected_delays) && throw(ArgumentError("No target lies inside the observed corridor support."))
    digest = request_digest === nothing ? bytes2hex(sha256(JSON.json(request))) : request_digest
    library_version = string(Base.pkgversion(Interpolations))

    projection = Dict{String,Any}(
        "contract" => CONTRACT_ID,
        "contractVersion" => CONTRACT_VERSION,
        "id" => projection_id,
        "corridor" => corridor,
        "frame" => frame,
        "authoritative" => false,
        "admission" => "UNADMITTED",
        "sourceIds" => source_ids,
        "missingSourceIds" => missing_source_ids,
        "results" => results,
        "coverage" => Dict(
            "status" => partial ? "partial" : "complete",
            "observedTargets" => observed_targets,
            "missingTargets" => missing_targets,
            "note" => "Targets outside observed support remain missing; missing source values are not imputed.",
        ),
        "model" => Dict(
            "language" => "Julia",
            "languageVersion" => string(VERSION),
            "library" => "Interpolations",
            "libraryVersion" => library_version,
            "method" => "gridded-linear+threshold-monte-carlo.v1",
            "randomSeed" => random_seed,
            "ensembleSize" => ensemble_size,
        ),
        "parameters" => Dict(
            "threshold" => threshold,
            "feedback" => feedback,
            "exponent" => exponent,
            "baseDelayHours" => base_delay,
        ),
        "preserves" => ["source-lineage", "partiality", "linear-reference-frame", "uncertainty-ensemble"],
        "invalidWhen" => ["insufficient-observed-support", "duplicate-position", "frame-missing", "lineage-missing"],
    )
    projection["summaryObservation"] = Dict(
        "contract" => "decision.observation",
        "contractVersion" => "decision.observation.v2",
        "id" => "obs-$projection_id",
        "subject" => corridor,
        "predicate" => "projected-corridor-delay-p90-maximum",
        "value" => maximum(projected_delays),
        "presence" => partial ? "partial" : "present",
        "unit" => "h",
        "acquisitionId" => "projection:$projection_id",
        "distributors" => ["internal:julia-contract"],
        "digest" => digest,
        "observationTime" => nothing,
        "observationScale" => nothing,
        "observationInterval" => nothing,
        "receiptTime" => nothing,
        "frame" => frame,
        "uncertainty" => JSON.json(Dict("method" => "monte-carlo", "p" => [0.10, 0.90], "ensembleSize" => ensemble_size)),
        "coverage" => Dict(
            "status" => partial ? "partial" : "complete",
            "observed" => ["target:$target" for target in observed_targets],
            "missing" => vcat(["source:$source" for source in missing_source_ids], ["target:$target" for target in missing_targets]),
            "note" => "The estimate summarizes the maximum projected p90 delay over covered targets.",
        ),
        "conflictsWith" => String[],
        "sourceKind" => "julia-nonlinear-projection",
        "sourceIds" => source_ids,
        "producer" => Dict(
            "tool" => CONTRACT_ID,
            "version" => CONTRACT_VERSION,
            "library" => "Interpolations",
            "libraryVersion" => library_version,
        ),
        "review" => "unreviewed",
        "kind" => "estimate",
        "derivedFrom" => nothing,
        "assumptions" => [
            "Utilization and uncertainty vary linearly between observed corridor positions.",
            "Delay grows nonlinearly only above the declared congestion threshold.",
            "The seeded Gaussian ensemble is a projection, not an admitted observation.",
        ],
    )
    projection
end

function main()
    raw = read(stdin, String)
    try
        request = JSON.parse(raw)
        request isa AbstractDict || throw(ArgumentError("The Julia projection input must be a JSON object."))
        output = project_corridor_delay(request; request_digest=bytes2hex(sha256(raw)))
        JSON.print(stdout, output)
        write(stdout, '\n')
    catch error
        JSON.print(stderr, Dict("error" => "julia-corridor-delay", "message" => sprint(showerror, error)))
        write(stderr, '\n')
        exit(2)
    end
end

if abspath(PROGRAM_FILE) == abspath(@__FILE__)
    main()
end
